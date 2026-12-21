//! Rewrites PLU and department numbers in every table that refers to them.
//!
//! Callers validate the request first and run these functions inside their own transaction.

use std::collections::HashMap;

use openscale_domain::PluKey;
use openscale_storage::StorageError;
use sqlx::{Row, SqliteConnection};

use crate::migration_engine::PluKeyRemap;

/// Keyboard operation that calls a PLU: `reference1` is the department and `reference2` the PLU.
const KEYBOARD_OP_PLU: u64 = 300;
/// Keyboard operations that select a department (temporary, permanent): `reference1` is its number.
const KEYBOARD_OPS_DEPARTMENT: [u64; 2] = [301, 316];

pub(crate) const BRANCH_PLUS: &str = "branch_plus";
pub(crate) const BRANCH_PRICES: &str = "branch_plu_prices";

pub(crate) fn key_columns(key: PluKey) -> (i64, i64) {
    (i64::from(key.did), key.plu as i64)
}

/// Temporary number for the `idx`-th moved entity. Real department numbers are never negative.
pub(crate) fn parked_did(idx: usize) -> i64 {
    -1 - idx as i64
}

async fn move_catalog_key(
    conn: &mut sqlx::SqliteConnection,
    store_id: &str,
    now_str: &str,
    from: (i64, i64),
    to: (i64, i64),
) -> Result<usize, StorageError> {
    let res = sqlx::query(
        r#"
        UPDATE plus
        SET did = ?, plu_number = ?, sync_version = sync_version + 1, updated_at = ?
        WHERE store_id = ? AND did = ? AND plu_number = ? AND deleted_at IS NULL
        "#,
    )
    .bind(to.0)
    .bind(to.1)
    .bind(now_str)
    .bind(store_id)
    .bind(from.0)
    .bind(from.1)
    .execute(conn)
    .await?;
    Ok(res.rows_affected() as usize)
}

/// `table` must be [`BRANCH_PLUS`] or [`BRANCH_PRICES`]. Neither has a store column, so the store is
/// matched through its branches.
async fn move_branch_key(
    conn: &mut sqlx::SqliteConnection,
    table: &'static str,
    store_id: &str,
    from: (i64, i64),
    to: (i64, i64),
) -> Result<usize, StorageError> {
    let sql = format!(
        "UPDATE {table} SET did = ?, plu_number = ? WHERE did = ? AND plu_number = ? \
         AND branch_id IN (SELECT id FROM branches WHERE store_id = ?)"
    );
    let res = sqlx::query(&sql)
        .bind(to.0)
        .bind(to.1)
        .bind(from.0)
        .bind(from.1)
        .bind(store_id)
        .execute(conn)
        .await?;
    Ok(res.rows_affected() as usize)
}

pub(crate) async fn clear_branch_key(
    conn: &mut sqlx::SqliteConnection,
    table: &'static str,
    store_id: &str,
    key: (i64, i64),
) -> Result<(), StorageError> {
    let sql = format!(
        "DELETE FROM {table} WHERE did = ? AND plu_number = ? \
         AND branch_id IN (SELECT id FROM branches WHERE store_id = ?)"
    );
    sqlx::query(&sql)
        .bind(key.0)
        .bind(key.1)
        .bind(store_id)
        .execute(conn)
        .await?;
    Ok(())
}

#[derive(Debug, Default)]
pub(crate) struct RemapCounts {
    pub catalog: usize,
    pub branch_plus: usize,
    pub branch_prices: usize,
    /// Copies under an old key that scales still hold.
    pub stale_scale_copies: usize,
}

/// Moves active PLUs, their branch assignments and their branch prices to new keys.
pub(crate) async fn remap_plu_keys(
    conn: &mut SqliteConnection,
    store_id: &str,
    now_str: &str,
    remaps: &[PluKeyRemap],
) -> Result<RemapCounts, StorageError> {
    let mut counts = RemapCounts::default();
    // Every source leaves its key before any destination is filled. Otherwise chains and swaps
    // (0 -> 5 while 5 -> 8) would hit the unique keys. Real department numbers are never negative.
    for (idx, remap) in remaps.iter().enumerate() {
        let parked = (parked_did(idx), remap.to.plu as i64);
        let from = key_columns(remap.from);
        counts.catalog += move_catalog_key(conn, store_id, now_str, from, parked).await?;
        move_branch_key(conn, BRANCH_PLUS, store_id, from, parked).await?;
        move_branch_key(conn, BRANCH_PRICES, store_id, from, parked).await?;
    }

    for (idx, remap) in remaps.iter().enumerate() {
        let parked = (parked_did(idx), remap.to.plu as i64);
        let to = key_columns(remap.to);

        // Only leftovers of deleted PLUs can still be here; the request was checked for
        // collisions with active ones.
        sqlx::query(
                "DELETE FROM plus WHERE store_id = ? AND did = ? AND plu_number = ? AND deleted_at IS NOT NULL",
            )
            .bind(store_id)
            .bind(to.0)
            .bind(to.1)
            .execute(&mut *conn)
            .await?;
        clear_branch_key(conn, BRANCH_PLUS, store_id, to).await?;
        clear_branch_key(conn, BRANCH_PRICES, store_id, to).await?;

        move_catalog_key(conn, store_id, now_str, parked, to).await?;
        counts.branch_plus += move_branch_key(conn, BRANCH_PLUS, store_id, parked, to).await?;
        counts.branch_prices += move_branch_key(conn, BRANCH_PRICES, store_id, parked, to).await?;

        // Checksums describe what each scale physically holds, so the old key keeps its row:
        // that is how a sync with deletes knows it still has to remove it. A scale that already
        // holds the destination key must receive it again.
        sqlx::query(
            r#"
                UPDATE scale_plu_checksums SET delta_hash = ''
                WHERE did = ? AND plu_number = ?
                  AND scale_id IN (SELECT id FROM scales WHERE store_id = ?)
                "#,
        )
        .bind(to.0)
        .bind(to.1)
        .bind(store_id)
        .execute(&mut *conn)
        .await?;
        let held: i64 = sqlx::query_scalar(
            r#"
                SELECT COUNT(*) FROM scale_plu_checksums
                WHERE did = ? AND plu_number = ?
                  AND scale_id IN (SELECT id FROM scales WHERE store_id = ?)
                "#,
        )
        .bind(i64::from(remap.from.did))
        .bind(remap.from.plu as i64)
        .bind(store_id)
        .fetch_one(&mut *conn)
        .await?;
        counts.stale_scale_copies += held as usize;
    }

    Ok(counts)
}

/// New numbers for the keys of stored keyboard designs.
#[derive(Debug, Default)]
pub(crate) struct KeyboardRemap {
    pub plus: HashMap<PluKey, PluKey>,
    pub departments: HashMap<u32, u32>,
}

/// What a keyboard key must point to after a remap.
struct KeyTarget {
    did: u32,
    /// Old and new PLU numbers, for keys that call a PLU.
    plu: Option<(u64, u64)>,
}

impl KeyboardRemap {
    fn target(
        &self,
        operation: Option<u64>,
        ref1: Option<u64>,
        ref2: Option<u64>,
    ) -> Option<KeyTarget> {
        let did = u32::try_from(ref1?).ok()?;
        if operation? == KEYBOARD_OP_PLU {
            let from = PluKey::new(did, ref2?).ok()?;
            let to = self.plus.get(&from)?;
            Some(KeyTarget {
                did: to.did,
                plu: Some((from.plu, to.plu)),
            })
        } else if KEYBOARD_OPS_DEPARTMENT.contains(&operation?) {
            let did = *self.departments.get(&did)?;
            Some(KeyTarget { did, plu: None })
        } else {
            None
        }
    }
}

/// A saved keyboard whose keys change.
pub(crate) struct RewrittenKeyboard {
    id: String,
    definition_json: String,
    raw_xml: Option<String>,
}

/// Saved keyboards of the store that `remap` changes, already rewritten but not stored.
pub(crate) async fn keyboards_to_rewrite(
    conn: &mut SqliteConnection,
    store_id: &str,
    remap: &KeyboardRemap,
) -> Result<Vec<RewrittenKeyboard>, StorageError> {
    let rows = sqlx::query(
        "SELECT id, definition_json, raw_xml FROM keyboard_designs WHERE store_id = ? AND deleted_at IS NULL",
    )
    .bind(store_id)
    .fetch_all(conn)
    .await?;

    let mut rewritten = Vec::new();
    for row in rows {
        let mut definition_json: String = row.try_get("definition_json")?;
        let mut raw_xml: Option<String> = row.try_get("raw_xml")?;

        let mut changed = false;
        // A design that is not valid JSON is opened from its XML, so it is left as it is.
        if let Ok(mut value) = serde_json::from_str::<serde_json::Value>(&definition_json)
            && rewrite_keyboard_json(&mut value, remap)
        {
            definition_json = serde_json::to_string(&value)?;
            changed = true;
        }
        if let Some(xml) = raw_xml.as_mut()
            && let Some(new_xml) = rewrite_keyboard_xml(xml, remap)
        {
            *xml = new_xml;
            changed = true;
        }
        if changed {
            rewritten.push(RewrittenKeyboard {
                id: row.try_get("id")?,
                definition_json,
                raw_xml,
            });
        }
    }
    Ok(rewritten)
}

/// Counts keyboard keys (operations `301` and `316`) across the store's active saved keyboards
/// that reference department `did`.
pub(crate) async fn count_department_keyboard_keys(
    executor: impl sqlx::SqliteExecutor<'_>,
    store_id: &str,
    did: u32,
) -> Result<usize, StorageError> {
    let rows = sqlx::query(
        "SELECT definition_json, raw_xml FROM keyboard_designs WHERE store_id = ? AND deleted_at IS NULL",
    )
    .bind(store_id)
    .fetch_all(executor)
    .await?;

    let target = u64::from(did);
    let mut total = 0usize;
    for row in rows {
        let definition_json: String = row.try_get("definition_json")?;
        let raw_xml: Option<String> = row.try_get("raw_xml")?;
        let json_hits = serde_json::from_str::<serde_json::Value>(&definition_json)
            .ok()
            .map_or(0, |val| count_department_keys_in_json(&val, target));
        if json_hits > 0 {
            total += json_hits;
        } else if let Some(xml) = raw_xml.as_deref() {
            total += count_department_keys_in_xml(xml, target);
        }
    }
    Ok(total)
}

fn count_department_keys_in_json(value: &serde_json::Value, did: u64) -> usize {
    use serde_json::Value;
    match value {
        Value::Object(map) => {
            let mut count = 0;
            let op = map.get("operationId").and_then(Value::as_u64);
            let r1 = map.get("reference1").and_then(Value::as_u64);
            if op.is_some_and(|o| KEYBOARD_OPS_DEPARTMENT.contains(&o)) && r1 == Some(did) {
                count += 1;
            }
            for child in map.values() {
                count += count_department_keys_in_json(child, did);
            }
            count
        }
        Value::Array(items) => items
            .iter()
            .map(|child| count_department_keys_in_json(child, did))
            .sum(),
        _ => 0,
    }
}

fn count_department_keys_in_xml(xml: &str, did: u64) -> usize {
    let mut count = 0;
    for piece in xml.split("<key ").skip(1) {
        let number = |name: &str| {
            xml_property(piece, name).and_then(|range| piece[range].trim().parse::<u64>().ok())
        };
        if number("operation_id").is_some_and(|o| KEYBOARD_OPS_DEPARTMENT.contains(&o))
            && number("reference_1") == Some(did)
        {
            count += 1;
        }
    }
    count
}

/// Applies `remap` to the store's saved keyboards and returns how many changed.
pub(crate) async fn rewrite_keyboards(
    conn: &mut SqliteConnection,
    store_id: &str,
    now_str: &str,
    remap: &KeyboardRemap,
) -> Result<usize, StorageError> {
    let keyboards = keyboards_to_rewrite(conn, store_id, remap).await?;
    for keyboard in &keyboards {
        sqlx::query(
            "UPDATE keyboard_designs SET definition_json = ?, raw_xml = ?, sync_version = sync_version + 1, updated_at = ? WHERE id = ?",
        )
        .bind(&keyboard.definition_json)
        .bind(&keyboard.raw_xml)
        .bind(now_str)
        .bind(&keyboard.id)
        .execute(&mut *conn)
        .await?;
    }
    Ok(keyboards.len())
}

/// Rewrites a stored `KeyboardDesignModel` and returns whether it changed.
fn rewrite_keyboard_json(value: &mut serde_json::Value, remap: &KeyboardRemap) -> bool {
    use serde_json::{Value, json};

    let mut changed = false;
    match value {
        Value::Object(map) => {
            let number = |name: &str| map.get(name).and_then(Value::as_u64);
            if let Some(target) = remap.target(
                number("operationId"),
                number("reference1"),
                number("reference2"),
            ) {
                map.insert("reference1".to_string(), json!(target.did));
                if let Some((from, to)) = target.plu {
                    map.insert("reference2".to_string(), json!(to));
                    // The number printed on the key; a custom text is left alone.
                    let printed = map.get("pluNumber").and_then(Value::as_str);
                    if printed == Some(from.to_string().as_str()) {
                        map.insert("pluNumber".to_string(), json!(to.to_string()));
                    }
                }
                changed = true;
            }
            for child in map.values_mut() {
                changed |= rewrite_keyboard_json(child, remap);
            }
        }
        Value::Array(items) => {
            for child in items {
                changed |= rewrite_keyboard_json(child, remap);
            }
        }
        _ => {}
    }
    changed
}

/// Same as [`rewrite_keyboard_json`] for the `<menu>` XML sent to XTi scales. `None` if unchanged.
fn rewrite_keyboard_xml(xml: &str, remap: &KeyboardRemap) -> Option<String> {
    let mut out = String::with_capacity(xml.len());
    let mut changed = false;
    // Each piece starts at one `<key `, so a key's properties are never mixed with its neighbour's.
    for (idx, piece) in xml.split("<key ").enumerate() {
        if idx > 0 {
            out.push_str("<key ");
        }
        let number = |name: &str| {
            xml_property(piece, name).and_then(|range| piece[range].trim().parse::<u64>().ok())
        };
        let Some(target) = remap.target(
            number("operation_id"),
            number("reference_1"),
            number("reference_2"),
        ) else {
            out.push_str(piece);
            continue;
        };
        let mut piece = piece.to_string();
        replace_xml_property(&mut piece, "reference_1", &target.did.to_string());
        if let Some((from, to)) = target.plu {
            replace_xml_property(&mut piece, "reference_2", &to.to_string());
            if xml_property(&piece, "plu_number")
                .is_some_and(|range| piece[range] == from.to_string())
            {
                replace_xml_property(&mut piece, "plu_number", &to.to_string());
            }
        }
        out.push_str(&piece);
        changed = true;
    }
    changed.then_some(out)
}

/// Position of the text of `<property ... name="{name}">text</property>`.
fn xml_property(xml: &str, name: &str) -> Option<std::ops::Range<usize>> {
    let marker = format!("name=\"{name}\">");
    let start = xml.find(&marker)? + marker.len();
    let end = start + xml[start..].find('<')?;
    Some(start..end)
}

fn replace_xml_property(xml: &mut String, name: &str, value: &str) {
    if let Some(range) = xml_property(xml, name) {
        xml.replace_range(range, value);
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    pub(crate) const KEYBOARD_XML: &str = r#"<menu id="1"><keyboard reference="1"><keys>
<key id="1"><property type="behaviour" name="operation_id">300</property><property type="behaviour" name="reference_1">150</property><property type="behaviour" name="reference_2">500</property><property type="text" name="plu_number">500</property><contains><key id="2"/></contains></key>
<key id="3"><property type="behaviour" name="operation_id">144</property><property type="behaviour" name="reference_1">150</property><property type="behaviour" name="reference_2">500</property><property type="text" name="plu_number">500</property></key>
<key id="4"><property type="behaviour" name="operation_id">316</property><property type="behaviour" name="reference_1">150</property><property type="behaviour" name="reference_2">0</property></key>
</keys></keyboard></menu>"#;

    fn key(did: u32, plu: u64) -> PluKey {
        PluKey::new(did, plu).unwrap()
    }

    #[test]
    fn keyboard_rewrite_changes_only_plu_and_department_keys() {
        let remap = KeyboardRemap {
            plus: HashMap::from([(key(150, 500), key(1, 501)), (key(1, 501), key(2, 7))]),
            departments: HashMap::from([(150, 1), (1, 2)]),
        };
        let xml = rewrite_keyboard_xml(KEYBOARD_XML, &remap).unwrap();
        let (plu_key, rest) = xml.split_once(r#"<key id="3">"#).unwrap();
        assert!(plu_key.contains(r#"name="reference_1">1<"#));
        assert!(plu_key.contains(r#"name="reference_2">501<"#));
        assert!(plu_key.contains(r#"name="plu_number">501<"#));
        assert!(plu_key.contains(r#"<contains><key id="2"/></contains>"#));
        let (tare_key, dept_key) = rest.split_once(r#"<key id="4">"#).unwrap();
        assert!(KEYBOARD_XML.contains(tare_key));
        assert!(dept_key.contains(r#"name="reference_1">1<"#));
        assert!(dept_key.contains(r#"name="reference_2">0<"#));
        assert!(rewrite_keyboard_xml(KEYBOARD_XML, &KeyboardRemap::default()).is_none());

        let mut json = serde_json::json!([
            {"operationId": 300, "reference1": 150, "reference2": 500, "pluNumber": "Oferta"},
            {"operationId": 144, "reference1": 150, "reference2": 500, "pluNumber": "500"},
            {"operationId": 301, "reference1": 150, "reference2": 0, "pluNumber": ""},
        ]);
        assert!(rewrite_keyboard_json(&mut json, &remap));
        assert_eq!(
            json,
            serde_json::json!([
                {"operationId": 300, "reference1": 1, "reference2": 501, "pluNumber": "Oferta"},
                {"operationId": 144, "reference1": 150, "reference2": 500, "pluNumber": "500"},
                {"operationId": 301, "reference1": 1, "reference2": 0, "pluNumber": ""},
            ])
        );
    }
}
