//! clipper-service's request and response bodies (`GET /api/clips/recent` lists the same
//! `ClipStatus` as `GET /api/clips/:clipId`), generated from the zod schemas in
//! projects/clipper/contracts by way of their JSON Schema (`nx generate-schemas clipper-contracts`
//! writes it; a test there fails while it's out of date).

typify::import_types!(schema = "../../../contracts/schemas/desktop.schema.json");

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_a_clip_status_with_fields_it_doesnt_know() {
        let status: ClipStatus = serde_json::from_value(serde_json::json!({
            "clipId": "k17abc",
            "durationSec": 120.5,
            "added": "later",
            "pipeline": {
                "stage": "ready",
                "clipJobId": "j1",
                "runId": "r1",
                "cuts": [{
                    "cutId": "c1", "index": 0, "startSec": 1.0, "endSec": 9.5, "title": "Ace",
                    "category": "clutch", "confidence": 0.9,
                    "bucket": "clipper", "key": "cuts/k17abc/r1/0.mp4", "sizeBytes": 1024
                }],
                "updatedAt": "2026-12-06T01:02:03.000Z"
            }
        }))
        .unwrap();
        let pipeline = status.pipeline.unwrap();
        assert_eq!(pipeline.stage, PipelineStage::Ready);
        assert_eq!(pipeline.cuts[0].key, "cuts/k17abc/r1/0.mp4");
    }

    #[test]
    fn reads_both_process_results() {
        let processing: ProcessedClip = serde_json::from_value(serde_json::json!({
            "status": "processing", "clipJobId": "j1", "runId": "r1",
            "stage": "proxying", "queued": true, "added": "later"
        }))
        .unwrap();
        assert!(matches!(
            processing,
            ProcessedClip::Processing {
                stage: PipelineStage::Proxying,
                queued: true,
                ..
            }
        ));
        let disabled: ProcessedClip =
            serde_json::from_value(serde_json::json!({ "status": "ai_disabled" })).unwrap();
        assert!(matches!(disabled, ProcessedClip::AiDisabled));
    }

    #[test]
    fn reads_an_errors_missing_parts() {
        let missing: ErrorBody = serde_json::from_value(serde_json::json!({
            "defined": true, "code": "CONFLICT", "status": 409,
            "message": "Clip c1 is missing 2 parts",
            "data": { "missingParts": [2, 5] }
        }))
        .unwrap();
        assert_eq!(missing.data.unwrap().missing_parts, [2, 5]);

        // A request that didn't validate has other data.
        let invalid: ErrorBody = serde_json::from_value(serde_json::json!({
            "defined": false, "code": "BAD_REQUEST", "status": 400, "message": "Too big",
            "data": { "issues": [{ "message": "Too big", "path": ["body", "sizeBytes"] }] }
        }))
        .unwrap();
        assert!(invalid.data.unwrap().missing_parts.is_empty());

        let plain: ErrorBody = serde_json::from_value(serde_json::json!({
            "defined": true, "code": "NOT_FOUND", "status": 404, "message": "No clip c1"
        }))
        .unwrap();
        assert!(plain.data.is_none());
    }

    #[test]
    fn checks_a_checksum_before_sending_it() {
        let clip = serde_json::json!({
            "checksumCrc64nvme": "not base64",
            "sizeBytes": 1, "durationSec": 1.0, "originalPath": "clip.mp4"
        });
        assert!(serde_json::from_value::<CreateClip>(clip).is_err());
    }
}
