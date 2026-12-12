//! Collects local persistence failures that happen after a scale has already been written.

use std::fmt::Display;

use uuid::Uuid;

/// Tracks bookkeeping writes that failed while synchronizing one scale.
///
/// Once a command reached the scale, aborting because SQLite rejected the bookkeeping would hide
/// what was really sent. The sync continues instead, every failure is logged, and the report
/// carries one summary warning.
#[derive(Debug)]
pub(crate) struct PersistenceIssues {
    scale_id: Uuid,
    lost_retries: usize,
    stale_records: usize,
    first_error: Option<String>,
}

impl PersistenceIssues {
    pub(crate) fn new(scale_id: Uuid) -> Self {
        Self {
            scale_id,
            lost_retries: 0,
            stale_records: 0,
            first_error: None,
        }
    }

    /// Checks the write that queues a failed operation: if lost, nothing will retry it.
    pub(crate) fn check_queued<T, E: Display>(&mut self, entity_key: &str, result: Result<T, E>) {
        if let Err(err) = result {
            self.lost_retries += 1;
            self.note(
                entity_key,
                "failed operation could not be queued for retry",
                &err,
            );
        }
    }

    /// Checks a status or checksum write: if lost, the operation may be repeated later.
    pub(crate) fn check_recorded<T, E: Display>(&mut self, entity_key: &str, result: Result<T, E>) {
        if let Err(err) = result {
            self.stale_records += 1;
            self.note(entity_key, "sync state could not be saved", &err);
        }
    }

    fn note(&mut self, entity_key: &str, what: &str, err: &impl Display) {
        tracing::error!(scale_id = %self.scale_id, entity_key, error = %err, "{what}");
        self.first_error.get_or_insert_with(|| err.to_string());
    }

    /// Places the summary first, so it is not buried under per-PLU warnings.
    pub(crate) fn report_into(self, warnings: &mut Vec<String>) {
        let Some(error) = self.first_error else {
            return;
        };
        let mut parts = Vec::new();
        if self.lost_retries > 0 {
            parts.push(format!(
                "{} operación(es) fallida(s) no quedaron en la cola de reintentos y deben enviarse de nuevo manualmente",
                self.lost_retries
            ));
        }
        if self.stale_records > 0 {
            parts.push(format!(
                "{} registro(s) de estado no se guardaron y podrían reenviarse",
                self.stale_records
            ));
        }
        warnings.insert(
            0,
            format!(
                "Error en la base de datos local: {} ({error})",
                parts.join("; ")
            ),
        );
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn successful_writes_add_no_warning() {
        let mut issues = PersistenceIssues::new(Uuid::nil());
        issues.check_queued("1:1", Ok::<_, String>(()));
        issues.check_recorded("1:1", Ok::<_, String>(()));
        let mut warnings = vec!["previo".to_string()];
        issues.report_into(&mut warnings);
        assert_eq!(warnings, ["previo"]);
    }

    #[test]
    fn failures_are_summarized_first_with_counts_and_first_cause() {
        let mut issues = PersistenceIssues::new(Uuid::nil());
        issues.check_queued("1:1", Err::<(), _>("disk full"));
        issues.check_queued("1:2", Err::<(), _>("other"));
        issues.check_recorded("1:3", Err::<(), _>("other"));
        let mut warnings = vec!["previo".to_string()];
        issues.report_into(&mut warnings);
        assert_eq!(warnings.len(), 2);
        assert!(warnings[0].contains("2 operación(es)"), "{}", warnings[0]);
        assert!(warnings[0].contains("1 registro(s)"), "{}", warnings[0]);
        assert!(warnings[0].contains("disk full"), "{}", warnings[0]);
        assert_eq!(warnings[1], "previo");
    }
}
