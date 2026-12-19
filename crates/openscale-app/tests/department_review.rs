//! What the user is asked when a scale does not fit the catalog, and what each answer does.

mod common;

use std::path::PathBuf;

use common::{add_new_scale, add_scale, app_with, key};
use openscale_app::{
    DepartmentMove, ImportSelection, OccupiedAction, OpenScaleApp, ReviewDecisions,
    ReviewIssueKind, ScaleDepartmentMove, ScaleReviewApplyRequest, ScaleReviewResult, SyncMode,
};
use openscale_domain::ScaleFamily;
use openscale_domain::types::new_id;
use uuid::Uuid;

use ScaleFamily::{AveryBerkelXs as Xs, AveryBerkelXti as Xti};

fn move_to(from_did: u32, to_did: u32) -> DepartmentMove {
    DepartmentMove {
        from_did,
        to_did,
        if_occupied: None,
        collisions: vec![],
    }
}

fn backups_dir() -> PathBuf {
    std::env::temp_dir().join(format!("openscale-review-{}", new_id()))
}

async fn issues(app: &OpenScaleApp, scale: Uuid) -> Vec<(u32, ReviewIssueKind)> {
    app.review_scale_departments(scale, false)
        .await
        .unwrap()
        .issues
        .iter()
        .map(|i| (i.did, i.kind))
        .collect()
}

/// Plans, applies, and carries the result out on every scale, as the wizard does.
async fn answer(app: &OpenScaleApp, scale: Uuid, decisions: ReviewDecisions) -> ScaleReviewResult {
    let plan = app.plan_scale_review(scale, &decisions).await.unwrap();
    assert!(plan.ready, "{plan:?}");
    let dir = backups_dir();
    let result = app
        .apply_scale_review(
            scale,
            ScaleReviewApplyRequest {
                decisions,
                fingerprint: plan.catalog.map(|p| p.fingerprint),
            },
            Some(&dir),
            "test",
        )
        .await
        .unwrap();
    let _ = std::fs::remove_dir_all(&dir);
    for status in app.list_scale_move_status().await.unwrap() {
        let report = app.deliver_department_moves(status.scale_id).await.unwrap();
        assert_eq!(
            (report.remaining, report.failures.len()),
            (0, 0),
            "{report:?}"
        );
    }
    result
}

async fn sync(app: &OpenScaleApp, scale: Uuid) {
    app.sync_scale(scale, SyncMode::Delta).await.unwrap();
}

async fn catalog(app: &OpenScaleApp) -> Vec<(u32, u64, String)> {
    let mut plus: Vec<_> = app
        .list_plus()
        .await
        .unwrap()
        .into_iter()
        .map(|p| (p.key.did, p.key.plu, p.description))
        .collect();
    plus.sort();
    plus
}

#[tokio::test]
async fn a_scale_that_matches_the_catalog_asks_nothing() {
    let app = app_with(&[(1, "CARNES")], &[(1, 100, "RES")]).await;
    let (scale, sim) = add_new_scale(&app, Xti, &[(1, "carnes")], &[(1, 300, "POLLO")]).await;

    assert!(app.list_department_notices().await.unwrap()[0].review_pending);
    sync(&app, scale).await;

    assert!(sim.keys().contains(&(1, 100)));
    assert!(app.list_department_notices().await.unwrap().is_empty());
}

/// The example the phase was defined with.
#[tokio::test]
async fn a_number_used_for_something_else_is_never_mixed_without_an_answer() {
    let app = app_with(&[(1, "GENERAL")], &[(1, 100, "PAN")]).await;
    let (scale, sim) = add_new_scale(&app, Xti, &[(1, "CARNES")], &[(1, 100, "RES")]).await;

    assert!(app.sync_scale(scale, SyncMode::Full).await.is_err());
    assert!(
        app.preview_import_from_scale(scale, ImportSelection::default())
            .await
            .is_err()
    );
    assert!(app.sync.import_from_scale(scale).await.is_err());
    assert_eq!(
        issues(&app, scale).await,
        [(1, ReviewIssueKind::DifferentContent)]
    );

    let plan = app
        .plan_scale_review(scale, &ReviewDecisions::default())
        .await
        .unwrap();
    assert_eq!((plan.ready, plan.undecided), (false, vec![1]));
    assert!(
        app.apply_scale_review(
            scale,
            ScaleReviewApplyRequest {
                decisions: ReviewDecisions::default(),
                fingerprint: None,
            },
            None,
            "test",
        )
        .await
        .is_err()
    );
    assert!(sim.lock().log.is_empty(), "nothing may reach the scale");
    assert_eq!(catalog(&app).await, [(1, 100, "PAN".to_string())]);
}

#[tokio::test]
async fn leaving_a_department_out_is_remembered_for_the_family() {
    let app = app_with(
        &[(0, "PRODUCTOS"), (1, "CARNES")],
        &[(0, 100, "PAN"), (1, 200, "RES")],
    )
    .await;
    let (first, sim) = add_new_scale(&app, Xti, &[], &[]).await;
    assert_eq!(
        issues(&app, first).await,
        [(0, ReviewIssueKind::OutOfRange)]
    );

    answer(
        &app,
        first,
        ReviewDecisions {
            leave_out: vec![0],
            ..Default::default()
        },
    )
    .await;
    sync(&app, first).await;
    assert_eq!(sim.keys(), [(1, 200)]);

    let notices = app.list_department_notices().await.unwrap();
    assert!(!notices[0].review_pending);
    assert_eq!(
        (notices[0].excluded[0].did, notices[0].excluded[0].plus),
        (0, 1)
    );
    assert!(notices[0].excluded[0].acknowledged);

    // A second XTi is not asked again, but the user can still reconsider.
    let (second, _) = add_new_scale(&app, Xti, &[], &[]).await;
    assert!(issues(&app, second).await.is_empty());
    let again = app.review_scale_departments(first, true).await.unwrap();
    assert_eq!(
        (again.issues[0].did, again.issues[0].suggested_did),
        (0, Some(2))
    );
    answer(
        &app,
        first,
        ReviewDecisions {
            moves: vec![move_to(0, 2)],
            ..Default::default()
        },
    )
    .await;
    sync(&app, first).await;
    assert_eq!(sim.keys(), [(1, 200), (2, 100)]);
    assert!(app.list_department_exclusions().await.unwrap().is_empty());
}

#[tokio::test]
async fn moving_to_a_free_number_reaches_both_families() {
    let app = app_with(&[(0, "PRODUCTOS")], &[(0, 100, "PAN")]).await;
    let (xs, xs_sim) = add_scale(&app, Xs, None).await;
    sync(&app, xs).await;
    let (xti, xti_sim) = add_new_scale(&app, Xti, &[], &[]).await;

    answer(
        &app,
        xti,
        ReviewDecisions {
            moves: vec![move_to(0, 5)],
            ..Default::default()
        },
    )
    .await;
    sync(&app, xti).await;

    assert_eq!(catalog(&app).await, [(5, 100, "PAN".to_string())]);
    assert_eq!(xs_sim.keys(), [(5, 100)]);
    assert_eq!(xti_sim.keys(), [(5, 100)]);
}

#[tokio::test]
async fn a_destination_used_on_the_scale_needs_a_backup_to_be_overwritten() {
    let app = app_with(&[(0, "PRODUCTOS")], &[(0, 100, "PAN"), (0, 200, "SAL")]).await;
    let (scale, sim) = add_new_scale(
        &app,
        Xti,
        &[(5, "CARNES")],
        &[(5, 100, "RES"), (5, 900, "CERDO")],
    )
    .await;
    let mut decisions = ReviewDecisions {
        moves: vec![move_to(0, 5)],
        ..Default::default()
    };

    let plan = app.plan_scale_review(scale, &decisions).await.unwrap();
    assert!(!plan.ready);
    assert_eq!((plan.clashes[0].did, plan.clashes[0].plus), (5, 2));

    // No backup, no overwrite, and the catalog stays as it was.
    decisions.overwrite = vec![5];
    let plan = app.plan_scale_review(scale, &decisions).await.unwrap();
    assert!(plan.ready);
    let blocked = std::env::temp_dir().join(format!("openscale-file-{}", new_id()));
    std::fs::write(&blocked, b"not a folder").unwrap();
    let request = ScaleReviewApplyRequest {
        decisions: decisions.clone(),
        fingerprint: plan.catalog.map(|p| p.fingerprint),
    };
    assert!(
        app.apply_scale_review(scale, request, Some(&blocked), "test")
            .await
            .is_err()
    );
    std::fs::remove_file(&blocked).unwrap();
    assert!(sim.lock().log.is_empty());
    assert_eq!(catalog(&app).await[0].0, 0);

    let result = answer(&app, scale, decisions).await;
    assert!(result.scale_backup_id.is_some());
    assert_eq!(
        sim.names(),
        [(5, 100, "PAN".to_string()), (5, 200, "SAL".to_string())]
    );
}

#[tokio::test]
async fn overwriting_the_same_number_leaves_only_the_catalog() {
    let app = app_with(&[(1, "GENERAL")], &[(1, 100, "PAN")]).await;
    let (scale, sim) = add_new_scale(
        &app,
        Xs,
        &[(1, "CARNES"), (2, "AVES")],
        &[(1, 100, "RES"), (1, 101, "CERDO"), (2, 100, "POLLO")],
    )
    .await;

    // Without catalog moves, only the backup of the scale can fail here.
    let blocked = std::env::temp_dir().join(format!("openscale-file-{}", new_id()));
    std::fs::write(&blocked, b"not a folder").unwrap();
    let request = ScaleReviewApplyRequest {
        decisions: ReviewDecisions {
            overwrite: vec![1],
            ..Default::default()
        },
        fingerprint: None,
    };
    let failed = app
        .apply_scale_review(scale, request, Some(&blocked), "test")
        .await;
    std::fs::remove_file(&blocked).unwrap();
    assert!(failed.is_err());
    assert!(app.list_scale_move_status().await.unwrap().is_empty());
    assert!(app.sync_scale(scale, SyncMode::Delta).await.is_err());

    answer(
        &app,
        scale,
        ReviewDecisions {
            overwrite: vec![1],
            ..Default::default()
        },
    )
    .await;

    assert_eq!(
        sim.names(),
        [(1, 100, "PAN".to_string()), (2, 100, "POLLO".to_string())]
    );
    assert_eq!(sim.lock().departments[&1], "GENERAL");
}

#[tokio::test]
async fn a_department_of_the_scale_can_enter_under_another_number() {
    let app = app_with(&[(1, "GENERAL")], &[(1, 100, "PAN")]).await;
    let (scale, sim) = add_new_scale(
        &app,
        Xti,
        &[(1, "CARNES")],
        &[(1, 100, "RES"), (1, 101, "CERDO")],
    )
    .await;

    let occupied = ReviewDecisions {
        scale_moves: vec![ScaleDepartmentMove {
            from_did: 1,
            to_did: 1,
        }],
        ..Default::default()
    };
    assert!(app.plan_scale_review(scale, &occupied).await.is_err());

    let result = answer(
        &app,
        scale,
        ReviewDecisions {
            scale_moves: vec![ScaleDepartmentMove {
                from_did: 1,
                to_did: 3,
            }],
            ..Default::default()
        },
    )
    .await;
    assert_eq!(result.imported_plus, 2);
    sync(&app, scale).await;

    let expected = [
        (1, 100, "PAN".to_string()),
        (3, 100, "RES".to_string()),
        (3, 101, "CERDO".to_string()),
    ];
    assert_eq!(catalog(&app).await, expected);
    assert_eq!(sim.names(), expected);
}

#[tokio::test]
async fn the_department_of_the_catalog_can_give_its_number_up() {
    let app = app_with(&[(1, "GENERAL")], &[(1, 100, "PAN")]).await;
    let (xs, xs_sim) = add_scale(&app, Xs, None).await;
    sync(&app, xs).await;
    let (xti, xti_sim) = add_new_scale(&app, Xti, &[(1, "CARNES")], &[(1, 100, "RES")]).await;

    answer(
        &app,
        xti,
        ReviewDecisions {
            moves: vec![move_to(1, 4)],
            ..Default::default()
        },
    )
    .await;
    sync(&app, xti).await;

    assert_eq!(xs_sim.keys(), [(4, 100)]);
    // The scale keeps its own 1:100, which can be imported now.
    assert_eq!(
        xti_sim.names(),
        [(1, 100, "RES".to_string()), (4, 100, "PAN".to_string())]
    );
}

#[tokio::test]
async fn merging_into_an_occupied_number_also_works_from_the_review() {
    let app = app_with(
        &[(0, "PRODUCTOS"), (5, "PAN")],
        &[(0, 100, "BOLILLO"), (5, 200, "DONA")],
    )
    .await;
    let (scale, sim) = add_new_scale(&app, Xti, &[], &[]).await;
    answer(
        &app,
        scale,
        ReviewDecisions {
            moves: vec![DepartmentMove {
                if_occupied: Some(OccupiedAction::Merge),
                ..move_to(0, 5)
            }],
            ..Default::default()
        },
    )
    .await;
    sync(&app, scale).await;
    assert_eq!(sim.keys(), [(5, 100), (5, 200)]);
}

#[tokio::test]
async fn a_scale_that_cannot_be_read_stays_pending() {
    let app = app_with(&[(1, "CARNES")], &[(1, 100, "RES")]).await;
    let (scale, sim) = add_new_scale(&app, Xs, &[], &[]).await;
    sim.lock().online = false;

    let review = app.review_scale_departments(scale, false).await.unwrap();
    assert!(review.pending && review.read_error.is_some());
    let request = ScaleReviewApplyRequest {
        decisions: ReviewDecisions::default(),
        fingerprint: None,
    };
    assert!(
        app.apply_scale_review(scale, request, None, "test")
            .await
            .is_err()
    );

    sim.reconnect();
    sync(&app, scale).await;
    assert_eq!(sim.keys(), [(1, 100)]);
}

#[tokio::test]
async fn departments_too_high_for_xs_are_asked_one_by_one() {
    let app = app_with(
        &[(100, "CARNES"), (200, "AVES")],
        &[(100, 1, "RES"), (200, 1, "POLLO")],
    )
    .await;
    let (scale, sim) = add_new_scale(&app, Xs, &[], &[]).await;
    assert_eq!(
        issues(&app, scale).await,
        [
            (100, ReviewIssueKind::OutOfRange),
            (200, ReviewIssueKind::OutOfRange)
        ]
    );
    answer(
        &app,
        scale,
        ReviewDecisions {
            moves: vec![move_to(100, 1)],
            leave_out: vec![200],
            ..Default::default()
        },
    )
    .await;
    sync(&app, scale).await;
    assert_eq!(sim.keys(), [(1, 1)]);
}

#[tokio::test]
async fn a_refused_product_can_be_overwritten_after_a_backup() {
    let app = app_with(&[(7, "PAN")], &[(7, 100, "BOLILLO")]).await;
    let (xs, sim) = add_scale(&app, Xs, None).await;
    sync(&app, xs).await;
    sim.lock()
        .plus
        .insert(key(5, 100), common::product(5, 100, "RES"));
    let moves = vec![move_to(7, 5)];
    let plan = app.plan_department_moves(&moves).await.unwrap();
    app.apply_department_moves(
        openscale_app::DepartmentMoveApplyRequest {
            moves,
            fingerprint: plan.fingerprint,
        },
        None,
        "test",
    )
    .await
    .unwrap();
    assert!(app.deliver_department_moves(xs).await.unwrap().remaining > 0);

    let dir = backups_dir();
    let report = app
        .overwrite_refused_products(xs, &dir, "test")
        .await
        .unwrap();
    assert!(std::fs::read_dir(&dir).unwrap().next().is_some());
    let _ = std::fs::remove_dir_all(&dir);
    assert_eq!(report.remaining, 0);
    assert_eq!(sim.names(), [(5, 100, "BOLILLO".to_string())]);
}

#[tokio::test]
async fn old_keys_are_recognized_after_several_moves() {
    let app = app_with(
        &[(0, "PRODUCTOS"), (3, "AVES")],
        &[(0, 100, "PAN"), (3, 1, "POLLO")],
    )
    .await;
    for (from, to) in [(0, 5), (5, 8)] {
        let moves = vec![move_to(from, to)];
        let plan = app.plan_department_moves(&moves).await.unwrap();
        let request = openscale_app::DepartmentMoveApplyRequest {
            moves,
            fingerprint: plan.fingerprint,
        };
        app.apply_department_moves(request, None, "test")
            .await
            .unwrap();
    }
    let found: Vec<_> = app
        .find_moved_keys(&[key(0, 100), key(5, 100), key(0, 999), key(3, 1), key(3, 2)])
        .await
        .unwrap()
        .into_iter()
        .map(|m| (m.from, m.to, m.exists))
        .collect();
    assert_eq!(
        found,
        [
            (key(0, 100), key(8, 100), true),
            (key(5, 100), key(8, 100), true),
            (key(0, 999), key(8, 999), false),
        ]
    );
}
