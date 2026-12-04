import {migrateTextVersions} from "./canvas-text-versions.mjs";
import {DRAMA_RUN_SCHEMA} from "./drama-runs.mjs";
import {CREATIVE_PAYLOAD_SCHEMA} from "./creative-payloads.mjs";
import {CREATIVE_SCOPE_INDEX_SCHEMA} from "./creative-scope-index.mjs";
import {DRAMA_SCOPE_BATCH_SCHEMA} from "./drama-scoped-batch-cas.mjs";
import{JOB_STATUSES,EXECUTION_MODES,ARTIFACT_KINDS}from"./contracts.mjs";
export const SCHEMA_VERSION=44;
const quoted=x=>x.map(s=>"'"+s+"'").join(",");
export const INITIAL_SCHEMA_SQL=`
CREATE TABLE IF NOT EXISTS schema_migrations(version INTEGER PRIMARY KEY,applied_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS projects(id TEXT PRIMARY KEY,document_json TEXT NOT NULL CHECK(json_valid(document_json)),revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>0),deleted_at INTEGER);
CREATE TABLE IF NOT EXISTS project_viewports(project_id TEXT PRIMARY KEY REFERENCES projects(id),viewport_json TEXT NOT NULL,revision INTEGER NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS blobs(id TEXT PRIMARY KEY,sha256 TEXT NOT NULL,byte_size INTEGER NOT NULL CHECK(byte_size>=0),mime TEXT NOT NULL,relative_path TEXT NOT NULL,status TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS jobs(
 id TEXT PRIMARY KEY,principal TEXT NOT NULL,project_scope TEXT NOT NULL,
 project_id TEXT REFERENCES projects(id),target_node_id TEXT,
 expected_project_revision INTEGER,source_fingerprint TEXT,
 idempotency_key TEXT NOT NULL,request_fingerprint TEXT NOT NULL,
 snapshot_json TEXT NOT NULL CHECK(json_valid(snapshot_json)),
 execution_mode TEXT NOT NULL CHECK(execution_mode IN (${quoted(EXECUTION_MODES)})),
 status TEXT NOT NULL CHECK(status IN (${quoted(JOB_STATUSES)})),
 upstream_task_id TEXT,attempt_id TEXT,submit_marker TEXT,submission_started_at INTEGER,
 created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL,
 UNIQUE(principal,project_scope,idempotency_key),
 CHECK((project_id IS NULL AND project_scope='') OR(project_id IS NOT NULL AND project_scope=project_id)),
 CHECK((project_id IS NULL AND target_node_id IS NULL) OR
 (project_id IS NOT NULL AND target_node_id IS NOT NULL AND expected_project_revision IS NOT NULL AND source_fingerprint IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS ix_jobs_status ON jobs(status,created_at);
CREATE TABLE IF NOT EXISTS job_attempts(id TEXT PRIMARY KEY,job_id TEXT NOT NULL REFERENCES jobs(id),phase TEXT NOT NULL,secret_version_ref TEXT,upstream_task_id TEXT,started_at INTEGER NOT NULL,finished_at INTEGER,outcome TEXT);
CREATE TABLE IF NOT EXISTS artifacts(
 id TEXT PRIMARY KEY,job_id TEXT NOT NULL REFERENCES jobs(id),
 port_id TEXT CHECK(port_id IS NULL OR length(port_id)>0),item_key TEXT NOT NULL CHECK(length(item_key)>0),
 blob_id TEXT NOT NULL REFERENCES blobs(id),
 kind TEXT NOT NULL CHECK(kind IN (${quoted(ARTIFACT_KINDS)})),
 mime TEXT NOT NULL,sha256 TEXT NOT NULL,metadata_json TEXT NOT NULL DEFAULT '{}'
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_artifacts_port ON artifacts(job_id,port_id,item_key) WHERE port_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_artifacts_no_port ON artifacts(job_id,item_key) WHERE port_id IS NULL;
CREATE TABLE IF NOT EXISTS materializations(id TEXT PRIMARY KEY,job_id TEXT NOT NULL REFERENCES jobs(id),artifact_id TEXT NOT NULL REFERENCES artifacts(id),project_id TEXT NOT NULL REFERENCES projects(id),status TEXT NOT NULL,node_id TEXT,reason TEXT,UNIQUE(project_id,artifact_id));
CREATE TABLE IF NOT EXISTS job_events(seq INTEGER PRIMARY KEY AUTOINCREMENT,job_id TEXT NOT NULL REFERENCES jobs(id),kind TEXT NOT NULL,payload_json TEXT NOT NULL CHECK(json_valid(payload_json)),created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS ix_job_events_job_seq ON job_events(job_id,seq);
CREATE TABLE IF NOT EXISTS skill_script_runs(id TEXT PRIMARY KEY,project_id TEXT NOT NULL REFERENCES projects(id),skill_id TEXT NOT NULL,version TEXT NOT NULL,status TEXT NOT NULL,result_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(result_json)),blob_refs_json TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(blob_refs_json)),created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL);
`;

/** Schema v2: versioned encrypted credentials. Cipher bytes are never in
 * channel configuration JSON or the jobs snapshot. Old versions are retained
 * across rotations for already-frozen jobs unless explicitly revoked.
 */
export const CREDENTIAL_SCHEMA_SQL=`
CREATE TABLE IF NOT EXISTS channels(
 id TEXT PRIMARY KEY,
 provider TEXT NOT NULL,
 display_name TEXT NOT NULL,
 current_version_id TEXT,
 created_at INTEGER NOT NULL,
 updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS credential_versions(
 id TEXT PRIMARY KEY,
 channel_id TEXT NOT NULL REFERENCES channels(id),
 version_num INTEGER NOT NULL CHECK(version_num>0),
 ciphertext BLOB NOT NULL CHECK(length(ciphertext)>0),
 created_at INTEGER NOT NULL,
 revoked_at INTEGER,
 UNIQUE(channel_id,version_num)
);
CREATE INDEX IF NOT EXISTS ix_credential_versions_channel ON credential_versions(channel_id,version_num);
CREATE TRIGGER IF NOT EXISTS credential_cipher_immutable
 BEFORE UPDATE OF ciphertext,channel_id,version_num ON credential_versions
 BEGIN SELECT RAISE(ABORT,'immutable_credential_version'); END;
CREATE TRIGGER IF NOT EXISTS credential_version_no_delete
 BEFORE DELETE ON credential_versions
 BEGIN SELECT RAISE(ABORT,'immutable_credential_version'); END;
`;

/** v3 durable ownership, restart receipt and the explicit submit barrier.
 * Leases are never reclaimed on timeout inside a live process: only the
 * exclusively locked replacement process performs startup recovery.
 */
export const COORDINATOR_SCHEMA_SQL=`
ALTER TABLE jobs ADD COLUMN lease_owner TEXT;
ALTER TABLE jobs ADD COLUMN lease_acquired_at INTEGER;
ALTER TABLE jobs ADD COLUMN lease_expires_at INTEGER;
ALTER TABLE jobs ADD COLUMN recovery_receipt_json TEXT CHECK(recovery_receipt_json IS NULL OR json_valid(recovery_receipt_json));
CREATE INDEX IF NOT EXISTS ix_jobs_lease ON jobs(lease_owner,status,created_at);
CREATE INDEX IF NOT EXISTS ix_job_attempts_job ON job_attempts(job_id,started_at);
`;

/** Compilation is pinned before /prompt. No recompilation in submit or restart paths. */
export const COMFY_PREPARATIONS_SCHEMA_SQL=`
CREATE TABLE IF NOT EXISTS comfy_job_preparations(
 job_id TEXT PRIMARY KEY REFERENCES jobs(id),
 graph_json TEXT NOT NULL CHECK(json_valid(graph_json)),
 capture_map_json TEXT NOT NULL CHECK(json_valid(capture_map_json)),
 graph_hash TEXT NOT NULL,
 image_files_json TEXT NOT NULL CHECK(json_valid(image_files_json)),
 workflow_node_id TEXT NOT NULL,
 created_at INTEGER NOT NULL
);
`;

/** Persisted poll and collection due-times. Never schedules a second submit. */
export const JOB_SCHEDULE_SCHEMA_SQL=`
ALTER TABLE materializations ADD COLUMN next_due_at INTEGER;
ALTER TABLE materializations ADD COLUMN fail_count INTEGER NOT NULL DEFAULT 0;
CREATE TABLE IF NOT EXISTS job_schedules(
 job_id TEXT PRIMARY KEY REFERENCES jobs(id),
 due_at INTEGER NOT NULL DEFAULT 0,
 poll_failures INTEGER NOT NULL DEFAULT 0,
 collect_failures INTEGER NOT NULL DEFAULT 0,
 last_reason TEXT,
 CHECK(poll_failures>=0 AND collect_failures>=0)
);
CREATE INDEX IF NOT EXISTS ix_job_schedules_due ON job_schedules(due_at);
`;
export const PROJECT_EVENTS_SCHEMA_SQL=`
CREATE TABLE IF NOT EXISTS project_events(
 seq INTEGER PRIMARY KEY AUTOINCREMENT,
 project_id TEXT NOT NULL REFERENCES projects(id),
 revision INTEGER NOT NULL CHECK(revision>0),
 kind TEXT NOT NULL CHECK(kind IN ('created','updated','materialized')),
 created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_project_events_project ON project_events(project_id,seq);
`;
/** Dedicated P2 state; graph revisions never change for viewport/chat updates. */
export const CANVAS_STATE_SCHEMA_SQL=`
CREATE TABLE IF NOT EXISTS project_chats(
 project_id TEXT PRIMARY KEY REFERENCES projects(id),
 sessions_json TEXT NOT NULL CHECK(json_valid(sessions_json)),
 active_chat_id TEXT,
 revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>0),
 updated_at INTEGER NOT NULL
);
`;
/** P4.4 local video -> TOS -> CreateAsset -> GetAsset.
 * 'creating' is an irreversible submit barrier; unknown outcomes must never
 * cause a second CreateAsset after an unclean restart.
 */
export const ARK_ASSET_SCHEMA_SQL=`
CREATE TABLE IF NOT EXISTS ark_asset_uploads(
 blob_id TEXT NOT NULL REFERENCES blobs(id),
 bucket TEXT NOT NULL,
 project_name TEXT NOT NULL,
 group_id TEXT NOT NULL,
 status TEXT NOT NULL CHECK(status IN ('staged','creating','processing','active','failed')),
 asset_id TEXT,
 object_key TEXT NOT NULL,
 updated_at INTEGER NOT NULL,
 PRIMARY KEY(blob_id,bucket,project_name,group_id)
);
CREATE INDEX IF NOT EXISTS ix_ark_asset_uploads_status ON ark_asset_uploads(status);
`;
/** P4.5: immutable Comfy workflow versions with replaceable named preset pointers. */
export const COMFY_REGISTRY_SCHEMA_SQL=`
CREATE TABLE IF NOT EXISTS comfy_template_versions(
 template_id TEXT NOT NULL,revision TEXT NOT NULL,payload_json TEXT NOT NULL CHECK(json_valid(payload_json)),
 created_at INTEGER NOT NULL,PRIMARY KEY(template_id,revision)
);
CREATE TABLE IF NOT EXISTS comfy_template_version_notes(
 template_id TEXT NOT NULL,revision TEXT NOT NULL,note TEXT NOT NULL DEFAULT '' CHECK(length(note)<=200),
 PRIMARY KEY(template_id,revision),FOREIGN KEY(template_id,revision) REFERENCES comfy_template_versions(template_id,revision) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS comfy_presets(
 id TEXT PRIMARY KEY,name TEXT NOT NULL,template_id TEXT NOT NULL,revision TEXT NOT NULL,
 updated_at INTEGER NOT NULL,
 FOREIGN KEY(template_id,revision) REFERENCES comfy_template_versions(template_id,revision)
);
CREATE INDEX IF NOT EXISTS ix_comfy_presets_template ON comfy_presets(template_id,revision);
`;
export const COMFY_WORKFLOW_SPLIT_SCHEMA_SQL=`
CREATE TABLE IF NOT EXISTS comfy_workflows(
 workflow_id TEXT PRIMARY KEY,name TEXT NOT NULL,source TEXT NOT NULL DEFAULT 'import',created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS comfy_workflow_versions(
 workflow_id TEXT NOT NULL,revision TEXT NOT NULL,template_id TEXT NOT NULL,workflow_hash TEXT NOT NULL CHECK(length(workflow_hash)=64),blob_refs_json TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(blob_refs_json)),created_at INTEGER NOT NULL,
 PRIMARY KEY(workflow_id,revision,template_id),UNIQUE(template_id,revision),FOREIGN KEY(workflow_id) REFERENCES comfy_workflows(workflow_id),
 FOREIGN KEY(template_id,revision) REFERENCES comfy_template_versions(template_id,revision)
);
`;
export const COMFY_TEMPLATE_NAMES_SCHEMA_SQL=`
CREATE TABLE IF NOT EXISTS comfy_template_names(
 template_id TEXT PRIMARY KEY,display_name TEXT NOT NULL CHECK(length(display_name) BETWEEN 1 AND 160),updated_at INTEGER NOT NULL
);
INSERT OR IGNORE INTO comfy_template_names(template_id,display_name,updated_at)
 SELECT p.template_id,p.name,p.updated_at FROM comfy_presets p
 WHERE p.id=(SELECT latest.id FROM comfy_presets latest WHERE latest.template_id=p.template_id ORDER BY latest.updated_at DESC,latest.id LIMIT 1);
INSERT OR IGNORE INTO comfy_template_names(template_id,display_name,updated_at)
 SELECT v.template_id,json_extract(v.payload_json,'$.name'),v.created_at FROM comfy_template_versions v
 WHERE json_type(v.payload_json,'$.name')='text';
UPDATE comfy_presets SET name=(SELECT display_name FROM comfy_template_names n WHERE n.template_id=comfy_presets.template_id)
 WHERE EXISTS(SELECT 1 FROM comfy_template_names n WHERE n.template_id=comfy_presets.template_id);
`;
export const COMFY_WORKFLOW_SPLIT_MIGRATION_SQL=`
UPDATE comfy_presets SET workflow_id=template_id WHERE workflow_id='';
CREATE TRIGGER IF NOT EXISTS blob_ref_dirty_comfy_workflow_versions_insert AFTER INSERT ON comfy_workflow_versions
 BEGIN UPDATE blob_ref_ledger_state SET dirty=1,change_seq=change_seq+1 WHERE id=1; END;
CREATE TRIGGER IF NOT EXISTS blob_ref_dirty_comfy_workflow_versions_update AFTER UPDATE ON comfy_workflow_versions
 BEGIN UPDATE blob_ref_ledger_state SET dirty=1,change_seq=change_seq+1 WHERE id=1; END;
CREATE TRIGGER IF NOT EXISTS blob_ref_dirty_comfy_workflow_versions_delete AFTER DELETE ON comfy_workflow_versions
 BEGIN UPDATE blob_ref_ledger_state SET dirty=1,change_seq=change_seq+1 WHERE id=1; END;
`;
function ensureColumn(db,table,column,definition){
 const columns=new Set(db.prepare(`PRAGMA table_info(${table})`).all().map(row=>row.name));
 if(!columns.has(column))db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
}
export const COMFY_WORKFLOW_SPLIT_BACKFILL_SQL=`
INSERT OR IGNORE INTO comfy_workflows(workflow_id,name,source,created_at,updated_at)
 SELECT template_id,json_extract(payload_json,'$.name'),'migration',created_at,created_at FROM comfy_template_versions;
`;
/** v10: Conservative persisted CAS references. Triggers only mark dirty in
 * the SAME SQLite transaction as source edits. A maintenance rebuild produces
 * the exact owner/hash rows; GC also rescans live sources before unlinking.
 */
export const BLOB_REF_LEDGER_SCHEMA_SQL=`
CREATE TABLE IF NOT EXISTS blob_ref_ledger_state(
 id INTEGER PRIMARY KEY CHECK(id=1),dirty INTEGER NOT NULL CHECK(dirty IN (0,1)),
 change_seq INTEGER NOT NULL DEFAULT 0,rebuilt_seq INTEGER NOT NULL DEFAULT 0,
 rebuilt_at INTEGER
);
INSERT OR IGNORE INTO blob_ref_ledger_state(id,dirty,change_seq,rebuilt_seq)
 VALUES(1,1,0,0);
CREATE TABLE IF NOT EXISTS blob_ref_ledger(
 source_kind TEXT NOT NULL,source_id TEXT NOT NULL,blob_id TEXT NOT NULL,
 PRIMARY KEY(source_kind,source_id,blob_id)
);
CREATE INDEX IF NOT EXISTS ix_blob_ref_ledger_blob ON blob_ref_ledger(blob_id);
CREATE TRIGGER IF NOT EXISTS blob_ref_dirty_projects_insert AFTER INSERT ON projects
 BEGIN UPDATE blob_ref_ledger_state SET dirty=1,change_seq=change_seq+1 WHERE id=1; END;
CREATE TRIGGER IF NOT EXISTS blob_ref_dirty_projects_update AFTER UPDATE ON projects
 BEGIN UPDATE blob_ref_ledger_state SET dirty=1,change_seq=change_seq+1 WHERE id=1; END;
CREATE TRIGGER IF NOT EXISTS blob_ref_dirty_projects_delete AFTER DELETE ON projects
 BEGIN UPDATE blob_ref_ledger_state SET dirty=1,change_seq=change_seq+1 WHERE id=1; END;
CREATE TRIGGER IF NOT EXISTS blob_ref_dirty_project_chats_insert AFTER INSERT ON project_chats
 BEGIN UPDATE blob_ref_ledger_state SET dirty=1,change_seq=change_seq+1 WHERE id=1; END;
CREATE TRIGGER IF NOT EXISTS blob_ref_dirty_project_chats_update AFTER UPDATE ON project_chats
 BEGIN UPDATE blob_ref_ledger_state SET dirty=1,change_seq=change_seq+1 WHERE id=1; END;
CREATE TRIGGER IF NOT EXISTS blob_ref_dirty_project_chats_delete AFTER DELETE ON project_chats
 BEGIN UPDATE blob_ref_ledger_state SET dirty=1,change_seq=change_seq+1 WHERE id=1; END;
CREATE TRIGGER IF NOT EXISTS blob_ref_dirty_jobs_insert AFTER INSERT ON jobs
 BEGIN UPDATE blob_ref_ledger_state SET dirty=1,change_seq=change_seq+1 WHERE id=1; END;
CREATE TRIGGER IF NOT EXISTS blob_ref_dirty_jobs_update AFTER UPDATE ON jobs
 BEGIN UPDATE blob_ref_ledger_state SET dirty=1,change_seq=change_seq+1 WHERE id=1; END;
CREATE TRIGGER IF NOT EXISTS blob_ref_dirty_jobs_delete AFTER DELETE ON jobs
 BEGIN UPDATE blob_ref_ledger_state SET dirty=1,change_seq=change_seq+1 WHERE id=1; END;
CREATE TRIGGER IF NOT EXISTS blob_ref_dirty_comfy_job_preparations_insert AFTER INSERT ON comfy_job_preparations
 BEGIN UPDATE blob_ref_ledger_state SET dirty=1,change_seq=change_seq+1 WHERE id=1; END;
CREATE TRIGGER IF NOT EXISTS blob_ref_dirty_comfy_job_preparations_update AFTER UPDATE ON comfy_job_preparations
 BEGIN UPDATE blob_ref_ledger_state SET dirty=1,change_seq=change_seq+1 WHERE id=1; END;
CREATE TRIGGER IF NOT EXISTS blob_ref_dirty_comfy_job_preparations_delete AFTER DELETE ON comfy_job_preparations
 BEGIN UPDATE blob_ref_ledger_state SET dirty=1,change_seq=change_seq+1 WHERE id=1; END;
CREATE TRIGGER IF NOT EXISTS blob_ref_dirty_artifacts_insert AFTER INSERT ON artifacts
 BEGIN UPDATE blob_ref_ledger_state SET dirty=1,change_seq=change_seq+1 WHERE id=1; END;
CREATE TRIGGER IF NOT EXISTS blob_ref_dirty_artifacts_update AFTER UPDATE ON artifacts
 BEGIN UPDATE blob_ref_ledger_state SET dirty=1,change_seq=change_seq+1 WHERE id=1; END;
CREATE TRIGGER IF NOT EXISTS blob_ref_dirty_artifacts_delete AFTER DELETE ON artifacts
 BEGIN UPDATE blob_ref_ledger_state SET dirty=1,change_seq=change_seq+1 WHERE id=1; END;
CREATE TRIGGER IF NOT EXISTS blob_ref_dirty_job_events_insert AFTER INSERT ON job_events
 BEGIN UPDATE blob_ref_ledger_state SET dirty=1,change_seq=change_seq+1 WHERE id=1; END;
CREATE TRIGGER IF NOT EXISTS blob_ref_dirty_job_events_update AFTER UPDATE ON job_events
 BEGIN UPDATE blob_ref_ledger_state SET dirty=1,change_seq=change_seq+1 WHERE id=1; END;
CREATE TRIGGER IF NOT EXISTS blob_ref_dirty_job_events_delete AFTER DELETE ON job_events
 BEGIN UPDATE blob_ref_ledger_state SET dirty=1,change_seq=change_seq+1 WHERE id=1; END;
CREATE TRIGGER IF NOT EXISTS blob_ref_dirty_skill_script_runs_insert AFTER INSERT ON skill_script_runs
 BEGIN UPDATE blob_ref_ledger_state SET dirty=1,change_seq=change_seq+1 WHERE id=1; END;
CREATE TRIGGER IF NOT EXISTS blob_ref_dirty_skill_script_runs_update AFTER UPDATE ON skill_script_runs
 BEGIN UPDATE blob_ref_ledger_state SET dirty=1,change_seq=change_seq+1 WHERE id=1; END;
CREATE TRIGGER IF NOT EXISTS blob_ref_dirty_skill_script_runs_delete AFTER DELETE ON skill_script_runs
 BEGIN UPDATE blob_ref_ledger_state SET dirty=1,change_seq=change_seq+1 WHERE id=1; END;
CREATE TRIGGER IF NOT EXISTS blob_ref_dirty_comfy_template_versions_insert AFTER INSERT ON comfy_template_versions
 BEGIN UPDATE blob_ref_ledger_state SET dirty=1,change_seq=change_seq+1 WHERE id=1; END;
CREATE TRIGGER IF NOT EXISTS blob_ref_dirty_comfy_template_versions_update AFTER UPDATE ON comfy_template_versions
 BEGIN UPDATE blob_ref_ledger_state SET dirty=1,change_seq=change_seq+1 WHERE id=1; END;
CREATE TRIGGER IF NOT EXISTS blob_ref_dirty_comfy_template_versions_delete AFTER DELETE ON comfy_template_versions
 BEGIN UPDATE blob_ref_ledger_state SET dirty=1,change_seq=change_seq+1 WHERE id=1; END;
CREATE TRIGGER IF NOT EXISTS blob_ref_dirty_ark_asset_uploads_insert AFTER INSERT ON ark_asset_uploads
 BEGIN UPDATE blob_ref_ledger_state SET dirty=1,change_seq=change_seq+1 WHERE id=1; END;
CREATE TRIGGER IF NOT EXISTS blob_ref_dirty_ark_asset_uploads_update AFTER UPDATE ON ark_asset_uploads
 BEGIN UPDATE blob_ref_ledger_state SET dirty=1,change_seq=change_seq+1 WHERE id=1; END;
CREATE TRIGGER IF NOT EXISTS blob_ref_dirty_ark_asset_uploads_delete AFTER DELETE ON ark_asset_uploads
 BEGIN UPDATE blob_ref_ledger_state SET dirty=1,change_seq=change_seq+1 WHERE id=1; END;
`;
/** P5.4a: Non-Canvas Asset Library metadata becomes backup-safe SQLite.
 * Binary media lives in the existing CAS BlobStore. Explicit browser imports
 * must upload and validate media before this catalog can point at it.
 */
export const ASSET_CATALOG_SCHEMA_SQL=`
CREATE TABLE IF NOT EXISTS asset_catalog(
 id INTEGER PRIMARY KEY CHECK(id=1),
 revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>0),
 assets_json TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(assets_json))
);
INSERT OR IGNORE INTO asset_catalog(id,revision,assets_json) VALUES(1,1,'[]');
CREATE TRIGGER IF NOT EXISTS blob_ref_dirty_asset_catalog_update AFTER UPDATE ON asset_catalog
 BEGIN UPDATE blob_ref_ledger_state SET dirty=1,change_seq=change_seq+1 WHERE id=1; END;
`;
/** v12: non-secret, revision-fenced UI settings. Encrypted credentials
 * remain exclusively in the existing vault; raw API keys are never settings.
 */
export const UI_SETTINGS_SCHEMA_SQL=`
CREATE TABLE IF NOT EXISTS ui_settings(
 name TEXT PRIMARY KEY CHECK(name IN ('model_config','theme')),
 revision INTEGER NOT NULL CHECK(revision>0),
 value_json TEXT NOT NULL CHECK(json_valid(value_json))
);
INSERT OR IGNORE INTO ui_settings(name,revision,value_json)
 VALUES('model_config',1,'{}');
INSERT OR IGNORE INTO ui_settings(name,revision,value_json)
 VALUES('theme',1,'"dark"');
`;
/** v13: authoritative Skill metadata, versioned text and optional original
 * archive bytes. The old browser IndexedDB is untouched and never a fallback.
 */
export const SKILL_REGISTRY_SCHEMA_SQL=`
CREATE TABLE IF NOT EXISTS skill_registry_state(id INTEGER PRIMARY KEY CHECK(id=1),revision INTEGER NOT NULL DEFAULT 1);
INSERT OR IGNORE INTO skill_registry_state(id,revision) VALUES(1,1);
CREATE TABLE IF NOT EXISTS skill_entries(
 id TEXT PRIMARY KEY,
 name TEXT NOT NULL,description TEXT NOT NULL,
 enabled INTEGER NOT NULL CHECK(enabled IN (0,1)),
 scope_project_id TEXT,
 active_version TEXT NOT NULL,
 updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS skill_versions(
 skill_id TEXT NOT NULL REFERENCES skill_entries(id) ON DELETE CASCADE,
 version TEXT NOT NULL,
 hash TEXT NOT NULL,
 manifest_json TEXT NOT NULL CHECK(json_valid(manifest_json)),
 skill_md TEXT NOT NULL,
 resources_json TEXT NOT NULL CHECK(json_valid(resources_json)),
 archive_bytes BLOB,
 PRIMARY KEY(skill_id,version)
);
`;
/** v14 short-lived server-issued authorization bound to exact CAS bytes.
 * Grant consumption and Job insertion are in a single SQLite transaction.
 */
export const SKILL_GRANT_SCHEMA_SQL=`
CREATE TABLE IF NOT EXISTS skill_job_grants(
 id TEXT PRIMARY KEY,
 project_id TEXT NOT NULL REFERENCES projects(id),
 blob_id TEXT NOT NULL REFERENCES blobs(id),
 registry_revision INTEGER NOT NULL,
 issued_at INTEGER NOT NULL,
 expires_at INTEGER NOT NULL,
 job_id TEXT UNIQUE REFERENCES jobs(id)
);
CREATE INDEX IF NOT EXISTS ix_skill_job_grants_project ON skill_job_grants(project_id,expires_at);
`;
/** v15: local Comfy execution instances share the SQLite JobCoordinator source of truth. */
export const COMFY_INSTANCES_SCHEMA_SQL=`
CREATE TABLE IF NOT EXISTS comfy_instances(
 id TEXT PRIMARY KEY,
 url TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS comfy_instance_registry_state(
 id INTEGER PRIMARY KEY CHECK(id=1)
);
`;
/** v16: history removal is an isolated visibility tombstone. Jobs, idempotency,
 * remote submission receipts, collected CAS artifacts and provenance remain intact.
 */
export const JOB_HISTORY_HIDDEN_SCHEMA_SQL=`
CREATE TABLE IF NOT EXISTS job_history_hidden(
 job_id TEXT PRIMARY KEY REFERENCES jobs(id),
 hidden_at INTEGER NOT NULL
);
`;
/** v17: durable upload barriers for custom provider asset IDs.
 * Never retry an ambiguous upload; the persisted uploading state blocks
 * automatic network replay until manual provider reconciliation.
 */
export const SCRIPT_ASSET_SCHEMA_SQL=`
CREATE TABLE IF NOT EXISTS script_asset_uploads(
 job_id TEXT NOT NULL REFERENCES jobs(id),
 reference_index INTEGER NOT NULL CHECK(reference_index>=0),
 blob_id TEXT NOT NULL REFERENCES blobs(id),
 script_fingerprint TEXT NOT NULL,
 status TEXT NOT NULL CHECK(status IN ('uploading','active','rejected')),
 remote_asset_id TEXT,
 updated_at INTEGER NOT NULL,
 PRIMARY KEY(job_id,reference_index),
 CHECK((status='active' AND remote_asset_id IS NOT NULL) OR
       (status!='active' AND remote_asset_id IS NULL))
);
CREATE INDEX IF NOT EXISTS ix_script_asset_upload_status ON script_asset_uploads(status);
CREATE TRIGGER IF NOT EXISTS blob_ref_dirty_script_asset_insert AFTER INSERT ON script_asset_uploads
 BEGIN UPDATE blob_ref_ledger_state SET dirty=1,change_seq=change_seq+1 WHERE id=1; END;
CREATE TRIGGER IF NOT EXISTS blob_ref_dirty_script_asset_update AFTER UPDATE ON script_asset_uploads
 BEGIN UPDATE blob_ref_ledger_state SET dirty=1,change_seq=change_seq+1 WHERE id=1; END;
CREATE TRIGGER IF NOT EXISTS blob_ref_dirty_script_asset_delete AFTER DELETE ON script_asset_uploads
 BEGIN UPDATE blob_ref_ledger_state SET dirty=1,change_seq=change_seq+1 WHERE id=1; END;
`;
/** v18: records verified PUT before an irreversible finalize POST. */
export const SCRIPT_FINALIZE_SCHEMA_SQL=`
CREATE TABLE IF NOT EXISTS script_asset_finalizations(
 job_id TEXT NOT NULL,
 reference_index INTEGER NOT NULL,
 blob_id TEXT NOT NULL REFERENCES blobs(id),
 finalize_fingerprint TEXT NOT NULL,
 asset_id TEXT NOT NULL,
 status TEXT NOT NULL CHECK(status IN ('uploaded','finalizing','completed')),
 updated_at INTEGER NOT NULL,
 PRIMARY KEY(job_id,reference_index),
 FOREIGN KEY(job_id,reference_index)
  REFERENCES script_asset_uploads(job_id,reference_index)
);
`;
/** v19: one safe-to-resume upload session; each signed PUT has a separate
 * irreversible request fence. No signed URLs, signatures, or Vault keys.
 */
export const SCRIPT_CHUNK_SCHEMA_SQL=`
CREATE TABLE IF NOT EXISTS script_asset_chunk_sessions(
 job_id TEXT NOT NULL,
 reference_index INTEGER NOT NULL,
 blob_id TEXT NOT NULL REFERENCES blobs(id),
 asset_id TEXT NOT NULL,
 grant_fingerprint TEXT NOT NULL,
 refresh_fingerprint TEXT NOT NULL,
 byte_size INTEGER NOT NULL CHECK(byte_size>0),
 part_size INTEGER NOT NULL CHECK(part_size>0),
 part_count INTEGER NOT NULL CHECK(part_count>=2 AND part_count<=8),
 updated_at INTEGER NOT NULL,
 PRIMARY KEY(job_id,reference_index),
 FOREIGN KEY(job_id,reference_index) REFERENCES script_asset_uploads(job_id,reference_index)
);
CREATE TABLE IF NOT EXISTS script_asset_chunks(
 job_id TEXT NOT NULL,
 reference_index INTEGER NOT NULL,
 part_number INTEGER NOT NULL CHECK(part_number>=1 AND part_number<=8),
 status TEXT NOT NULL CHECK(status IN ('ready','uploading','uploaded')),
 etag TEXT,
 updated_at INTEGER NOT NULL,
 PRIMARY KEY(job_id,reference_index,part_number),
 FOREIGN KEY(job_id,reference_index) REFERENCES script_asset_chunk_sessions(job_id,reference_index),
 CHECK((status='uploaded' AND etag IS NOT NULL) OR
       (status!='uploaded' AND etag IS NULL))
);
`;
/** P0a: task identity and guidance-only persistence; no execution implied. */
export const ASSISTANT_TASK_SCHEMA_SQL=`
CREATE TABLE IF NOT EXISTS assistant_tasks(
 id TEXT PRIMARY KEY,project_id TEXT NOT NULL REFERENCES projects(id),
 chat_session_id TEXT NOT NULL,root_message_id TEXT NOT NULL,
 status TEXT NOT NULL DEFAULT 'planning' CHECK(status IN ('planning','ready','waiting_approval','running','waiting_external','blocked','needs_reconcile','cancelling','failed','completed','cancelled')),
 active_plan_version INTEGER NOT NULL DEFAULT 1 CHECK(active_plan_version>0),
 active_step_id TEXT,original_request TEXT NOT NULL,
 goal_json TEXT NOT NULL CHECK(json_valid(goal_json)),constraints_json TEXT NOT NULL CHECK(json_valid(constraints_json)),
 summary_json TEXT NOT NULL CHECK(json_valid(summary_json)),context_policy_json TEXT NOT NULL CHECK(json_valid(context_policy_json)),
 cancel_requested_at INTEGER,read_only INTEGER NOT NULL DEFAULT 0 CHECK(read_only IN (0,1)),
 created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL,finished_at INTEGER,
 UNIQUE(project_id,chat_session_id,root_message_id)
);
CREATE INDEX IF NOT EXISTS ix_assistant_tasks_chat ON assistant_tasks(project_id,chat_session_id,updated_at);
CREATE TABLE IF NOT EXISTS assistant_task_steps(
 id TEXT PRIMARY KEY,task_id TEXT NOT NULL REFERENCES assistant_tasks(id),
 plan_version INTEGER NOT NULL CHECK(plan_version>0),ordinal INTEGER NOT NULL CHECK(ordinal>=0),
 kind TEXT NOT NULL CHECK(kind IN ('canvas_mutation','skill_script','model_job','comfy_workflow','wait_external','materialize','clarification')),
 status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','ready','waiting_approval','submitting','running','waiting_external','succeeded','failed','skipped','blocked','needs_reconcile')),
 required INTEGER NOT NULL DEFAULT 1 CHECK(required IN (0,1)),
 depends_on_json TEXT NOT NULL CHECK(json_valid(depends_on_json)),
 action_json TEXT NOT NULL CHECK(json_valid(action_json)),action_digest TEXT NOT NULL,
 preconditions_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(preconditions_json)),
 approval_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(approval_json)),
 receipt_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(receipt_json)),
 receipt_trust TEXT NOT NULL DEFAULT 'none' CHECK(receipt_trust IN ('none','client_reported','server_committed')),
 result_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(result_json)),
 error_code TEXT,superseded_at INTEGER,lease_owner TEXT,lease_expires_at INTEGER,
 attempt_count INTEGER NOT NULL DEFAULT 0 CHECK(attempt_count>=0),
 created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL,
 UNIQUE(task_id,plan_version,ordinal)
);
CREATE TABLE IF NOT EXISTS assistant_task_attempts(
 id TEXT PRIMARY KEY,task_id TEXT NOT NULL REFERENCES assistant_tasks(id),
 step_id TEXT NOT NULL REFERENCES assistant_task_steps(id),
 attempt_no INTEGER NOT NULL CHECK(attempt_no>=1),
 project_id TEXT NOT NULL REFERENCES projects(id),execution_key TEXT NOT NULL,
 action_digest TEXT NOT NULL,request_fingerprint TEXT NOT NULL,
 frozen_snapshot_json TEXT NOT NULL CHECK(json_valid(frozen_snapshot_json)),
 status TEXT NOT NULL,external_kind TEXT,external_id TEXT,submit_marker TEXT,
 submitted_at INTEGER,lease_owner TEXT,
 evidence_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(evidence_json)),
 created_at INTEGER NOT NULL,finished_at INTEGER,
 UNIQUE(step_id,attempt_no),UNIQUE(project_id,execution_key)
);
CREATE TABLE IF NOT EXISTS assistant_task_events(
 seq INTEGER PRIMARY KEY AUTOINCREMENT,task_id TEXT NOT NULL REFERENCES assistant_tasks(id),
 step_id TEXT REFERENCES assistant_task_steps(id),kind TEXT NOT NULL,
 payload_json TEXT NOT NULL CHECK(json_valid(payload_json)),created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_assistant_task_events ON assistant_task_events(task_id,seq);
CREATE TABLE IF NOT EXISTS assistant_task_commands(
 project_id TEXT NOT NULL REFERENCES projects(id),request_id TEXT NOT NULL,
 task_id TEXT REFERENCES assistant_tasks(id),command_kind TEXT NOT NULL,payload_digest TEXT NOT NULL,
 status TEXT NOT NULL CHECK(status IN ('completed','in_progress','needs_reconcile')),
 response_json TEXT NOT NULL CHECK(json_valid(response_json)),created_at INTEGER NOT NULL,
 PRIMARY KEY(project_id,request_id)
);
`;

/** P0b: immutable per-upstream-POST audit for task-scoped inference. */
export const ASSISTANT_MODEL_CALL_SCHEMA_SQL=`
CREATE TABLE IF NOT EXISTS assistant_model_calls(
 id TEXT PRIMARY KEY,project_id TEXT NOT NULL REFERENCES projects(id),
 task_id TEXT NOT NULL REFERENCES assistant_tasks(id),
 request_id TEXT NOT NULL,
 call_index INTEGER NOT NULL CHECK(call_index>=0),
 call_kind TEXT NOT NULL CHECK(call_kind IN ('initial','skill_tool_round','skill_fallback','skill_execution_repair','format_repair','script_continuation')),
 parent_call_id TEXT,
 provider TEXT NOT NULL,model TEXT NOT NULL,request_digest TEXT NOT NULL,
 status TEXT NOT NULL CHECK(status IN ('submitting','succeeded','failed','needs_reconcile')),
 submit_marker TEXT NOT NULL,started_at INTEGER NOT NULL,finished_at INTEGER,
 result_digest TEXT,error_code TEXT,
 UNIQUE(project_id,request_id,call_index),
 FOREIGN KEY(project_id,request_id) REFERENCES assistant_task_commands(project_id,request_id)
);
CREATE INDEX IF NOT EXISTS ix_assistant_model_calls_task ON assistant_model_calls(task_id,started_at,id);
`;

/** P2b: Task owns frozen CAS refs before Job or Skill Run exists. */
export const ASSISTANT_TASK_BLOB_REFERENCE_SCHEMA_SQL=`
CREATE TRIGGER IF NOT EXISTS blob_ref_dirty_assistant_tasks_insert AFTER INSERT ON assistant_tasks
 BEGIN UPDATE blob_ref_ledger_state SET dirty=1,change_seq=change_seq+1 WHERE id=1; END;
CREATE TRIGGER IF NOT EXISTS blob_ref_dirty_assistant_tasks_update AFTER UPDATE ON assistant_tasks
 BEGIN UPDATE blob_ref_ledger_state SET dirty=1,change_seq=change_seq+1 WHERE id=1; END;
CREATE TRIGGER IF NOT EXISTS blob_ref_dirty_assistant_tasks_delete AFTER DELETE ON assistant_tasks
 BEGIN UPDATE blob_ref_ledger_state SET dirty=1,change_seq=change_seq+1 WHERE id=1; END;
CREATE TRIGGER IF NOT EXISTS blob_ref_dirty_assistant_task_steps_insert AFTER INSERT ON assistant_task_steps
 BEGIN UPDATE blob_ref_ledger_state SET dirty=1,change_seq=change_seq+1 WHERE id=1; END;
CREATE TRIGGER IF NOT EXISTS blob_ref_dirty_assistant_task_steps_update AFTER UPDATE ON assistant_task_steps
 BEGIN UPDATE blob_ref_ledger_state SET dirty=1,change_seq=change_seq+1 WHERE id=1; END;
CREATE TRIGGER IF NOT EXISTS blob_ref_dirty_assistant_task_steps_delete AFTER DELETE ON assistant_task_steps
 BEGIN UPDATE blob_ref_ledger_state SET dirty=1,change_seq=change_seq+1 WHERE id=1; END;
CREATE TRIGGER IF NOT EXISTS blob_ref_dirty_assistant_task_attempts_insert AFTER INSERT ON assistant_task_attempts
 BEGIN UPDATE blob_ref_ledger_state SET dirty=1,change_seq=change_seq+1 WHERE id=1; END;
CREATE TRIGGER IF NOT EXISTS blob_ref_dirty_assistant_task_attempts_update AFTER UPDATE ON assistant_task_attempts
 BEGIN UPDATE blob_ref_ledger_state SET dirty=1,change_seq=change_seq+1 WHERE id=1; END;
CREATE TRIGGER IF NOT EXISTS blob_ref_dirty_assistant_task_attempts_delete AFTER DELETE ON assistant_task_attempts
 BEGIN UPDATE blob_ref_ledger_state SET dirty=1,change_seq=change_seq+1 WHERE id=1; END;
UPDATE blob_ref_ledger_state SET dirty=1,change_seq=change_seq+1 WHERE id=1;
`;

/** P3b: ordered generation intents; no Job or external side effect at this stage. */
export const ASSISTANT_TASK_RUN_SEQUENCE_SCHEMA_SQL=`
CREATE TABLE IF NOT EXISTS assistant_task_run_sequences(
 id TEXT PRIMARY KEY,project_id TEXT NOT NULL REFERENCES projects(id),
 task_id TEXT NOT NULL REFERENCES assistant_tasks(id),
 plan_version INTEGER NOT NULL CHECK(plan_version>0),
 source_message_id TEXT NOT NULL,base_step_id TEXT REFERENCES assistant_task_steps(id),
 actions_json TEXT NOT NULL CHECK(json_valid(actions_json)),
 intent_digest TEXT NOT NULL,
 expected_project_revision INTEGER NOT NULL CHECK(expected_project_revision>0),
 status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','cancelled')),
 created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL,
 UNIQUE(task_id,source_message_id)
);
CREATE INDEX IF NOT EXISTS ix_task_sequences_task ON assistant_task_run_sequences(task_id,created_at);
`;

/** P3c: one Task may be linked to several local chat conversations. */
export const ASSISTANT_TASK_CHAT_LINK_SCHEMA_SQL=`
CREATE TABLE IF NOT EXISTS assistant_task_chat_links(
 task_id TEXT NOT NULL REFERENCES assistant_tasks(id) ON DELETE CASCADE,
 project_id TEXT NOT NULL REFERENCES projects(id),
 chat_session_id TEXT NOT NULL,
 linked_at INTEGER NOT NULL,
 PRIMARY KEY(task_id,chat_session_id)
);
CREATE INDEX IF NOT EXISTS ix_assistant_task_chat_links_project_chat
 ON assistant_task_chat_links(project_id,chat_session_id,linked_at DESC);
`;

/** P3c3a: user-committed, immutable selection of one trusted prior output.
 * No Job or provider side effect is permitted at this stage.
 */
export const ASSISTANT_TASK_RUN_INPUT_SELECTION_SCHEMA_SQL=`
CREATE TABLE IF NOT EXISTS assistant_task_run_input_selections(
 sequence_id TEXT NOT NULL REFERENCES assistant_task_run_sequences(id),
 task_id TEXT NOT NULL REFERENCES assistant_tasks(id),
 project_id TEXT NOT NULL REFERENCES projects(id),
 plan_version INTEGER NOT NULL CHECK(plan_version>0),
 run_index INTEGER NOT NULL CHECK(run_index IN (1,2)),
 artifact_id TEXT NOT NULL REFERENCES artifacts(id),
 material_step_id TEXT NOT NULL REFERENCES assistant_task_steps(id),
 source_sha256 TEXT NOT NULL CHECK(length(source_sha256)=64),
 project_revision INTEGER NOT NULL CHECK(project_revision>0),
 selected_at INTEGER NOT NULL,
 PRIMARY KEY(sequence_id,run_index)
);
CREATE INDEX IF NOT EXISTS ix_assistant_task_run_input_selection_task ON assistant_task_run_input_selections(task_id,plan_version);
`;
/** P3c3b: immutable mutually-exclusive branch skip receipts (no provider calls). */
export const ASSISTANT_TASK_RUN_BRANCH_SCHEMA_SQL=`
CREATE TABLE IF NOT EXISTS assistant_task_run_branch_skips(
 sequence_id TEXT NOT NULL REFERENCES assistant_task_run_sequences(id),
 task_id TEXT NOT NULL REFERENCES assistant_tasks(id),
 project_id TEXT NOT NULL REFERENCES projects(id),
 plan_version INTEGER NOT NULL CHECK(plan_version>0),
 run_index INTEGER NOT NULL CHECK(run_index IN (1,2)),
 source_step_id TEXT NOT NULL REFERENCES assistant_task_steps(id),
 material_step_id TEXT NOT NULL REFERENCES assistant_task_steps(id),
 evidence_digest TEXT NOT NULL CHECK(length(evidence_digest)=64),
 receipt_json TEXT NOT NULL CHECK(json_valid(receipt_json)),
 skipped_at INTEGER NOT NULL,
 PRIMARY KEY(sequence_id,run_index)
);
CREATE INDEX IF NOT EXISTS ix_assistant_task_run_branch_skips_task ON assistant_task_run_branch_skips(task_id,plan_version);
`;
/** P3c3c: an explicit, immutable join of two committed media steps and one
 * server-trusted mutually exclusive branch skip; never a provider submission.
 */
export const ASSISTANT_TASK_RUN_JOIN_SCHEMA_SQL=`
CREATE TABLE IF NOT EXISTS assistant_task_run_joins(
 sequence_id TEXT NOT NULL REFERENCES assistant_task_run_sequences(id),
 task_id TEXT NOT NULL REFERENCES assistant_tasks(id),
 project_id TEXT NOT NULL REFERENCES projects(id),
 plan_version INTEGER NOT NULL CHECK(plan_version>0),
 run_index INTEGER NOT NULL CHECK(run_index=3),
 source_step_id TEXT NOT NULL REFERENCES assistant_task_steps(id),
 source_material_step_id TEXT NOT NULL REFERENCES assistant_task_steps(id),
 executed_index INTEGER NOT NULL CHECK(executed_index IN (1,2)),
 executed_step_id TEXT NOT NULL REFERENCES assistant_task_steps(id),
 executed_material_step_id TEXT NOT NULL REFERENCES assistant_task_steps(id),
 skipped_index INTEGER NOT NULL CHECK(skipped_index IN (1,2)),
 skip_evidence_digest TEXT NOT NULL CHECK(length(skip_evidence_digest)=64),
 evidence_digest TEXT NOT NULL CHECK(length(evidence_digest)=64),
 receipt_json TEXT NOT NULL CHECK(json_valid(receipt_json)),
 joined_at INTEGER NOT NULL,
 PRIMARY KEY(sequence_id,run_index),
 CHECK(executed_index<>skipped_index)
);
CREATE INDEX IF NOT EXISTS ix_assistant_task_run_joins_task ON assistant_task_run_joins(task_id,plan_version);
`;
/** P3c3d: immutable source failure proof and explicit cross-plan failover. */
export const ASSISTANT_TASK_RUN_FAILOVER_SCHEMA_SQL=`
CREATE TABLE IF NOT EXISTS assistant_task_run_failovers(
 sequence_id TEXT PRIMARY KEY REFERENCES assistant_task_run_sequences(id),
 task_id TEXT NOT NULL REFERENCES assistant_tasks(id),
 project_id TEXT NOT NULL REFERENCES projects(id),
 plan_version INTEGER NOT NULL CHECK(plan_version>1),
 source_sequence_id TEXT NOT NULL REFERENCES assistant_task_run_sequences(id),
 source_step_id TEXT NOT NULL REFERENCES assistant_task_steps(id),
 source_job_id TEXT NOT NULL REFERENCES jobs(id),
 source_attempt_id TEXT NOT NULL REFERENCES assistant_task_attempts(id),
 source_plan_version INTEGER NOT NULL CHECK(source_plan_version>0),
 source_run_index INTEGER NOT NULL CHECK(source_run_index>=0),
 evidence_digest TEXT NOT NULL CHECK(length(evidence_digest)=64),
 receipt_json TEXT NOT NULL CHECK(json_valid(receipt_json)),
 confirmed_at INTEGER NOT NULL,
 UNIQUE(source_step_id)
);
CREATE INDEX IF NOT EXISTS ix_assistant_task_run_failovers_task
 ON assistant_task_run_failovers(task_id,plan_version);
`;
const ASSISTANT_CONVERSATION_SCHEMA_SQL=`
CREATE TABLE IF NOT EXISTS assistant_conversation_deletions(
 project_id TEXT NOT NULL REFERENCES projects(id), session_id TEXT NOT NULL,
 PRIMARY KEY(project_id,session_id)
);
CREATE TABLE IF NOT EXISTS assistant_conversation_turns(
 seq INTEGER PRIMARY KEY AUTOINCREMENT,
 project_id TEXT NOT NULL REFERENCES projects(id), session_id TEXT NOT NULL,
 turn_id TEXT NOT NULL, user_text TEXT NOT NULL, task_id TEXT, created_at INTEGER NOT NULL,
 UNIQUE(project_id,session_id,turn_id)
);
CREATE INDEX IF NOT EXISTS assistant_conversation_history
 ON assistant_conversation_turns(project_id,session_id,seq);
CREATE TABLE IF NOT EXISTS assistant_conversation_requests(
 turn_seq INTEGER NOT NULL REFERENCES assistant_conversation_turns(seq) ON DELETE CASCADE,
 request_id TEXT NOT NULL, digest TEXT NOT NULL, state TEXT NOT NULL,
 final INTEGER NOT NULL DEFAULT 0, policy_json TEXT NOT NULL, response_json TEXT,
 error_code TEXT, PRIMARY KEY(turn_seq,request_id)
);
CREATE INDEX IF NOT EXISTS assistant_conversation_in_progress
 ON assistant_conversation_requests(turn_seq) WHERE state IN ('pending','submitting');
CREATE TABLE IF NOT EXISTS assistant_conversation_tool_refs(
 turn_seq INTEGER NOT NULL, request_id TEXT NOT NULL, call_id TEXT NOT NULL,
 kind TEXT NOT NULL, node_ids_json TEXT NOT NULL,
 PRIMARY KEY(turn_seq,request_id,call_id,kind),
 FOREIGN KEY(turn_seq,request_id) REFERENCES assistant_conversation_requests(turn_seq,request_id) ON DELETE CASCADE
);
CREATE TABLE IF NOT EXISTS assistant_conversation_checkpoints(
 project_id TEXT NOT NULL REFERENCES projects(id), session_id TEXT NOT NULL,
 policy_key TEXT NOT NULL, through_seq INTEGER NOT NULL, version INTEGER NOT NULL,
 entries_json TEXT NOT NULL, PRIMARY KEY(project_id,session_id,policy_key,through_seq,version)
);
`;
export function initializeSchema(db){
 db.exec("PRAGMA foreign_keys=ON;PRAGMA busy_timeout=5000;BEGIN IMMEDIATE");
 try{
  db.exec(INITIAL_SCHEMA_SQL);
  const version=db.prepare("SELECT MAX(version) AS v FROM schema_migrations").get().v??0;
  if(version>SCHEMA_VERSION)throw Error("database_schema_too_new");
  if(version<34)db.exec(ASSISTANT_CONVERSATION_SCHEMA_SQL);
  if(version<2)db.exec(CREDENTIAL_SCHEMA_SQL);
  if(version<3)db.exec(COORDINATOR_SCHEMA_SQL);
  if(version<4)db.exec(COMFY_PREPARATIONS_SCHEMA_SQL);
  if(version<5)db.exec(JOB_SCHEDULE_SCHEMA_SQL);
  if(version<6)db.exec(PROJECT_EVENTS_SCHEMA_SQL);
  if(version<7){
   db.exec(CANVAS_STATE_SCHEMA_SQL);
   db.prepare(`INSERT OR IGNORE INTO project_viewports(project_id,viewport_json,revision)
    SELECT id, CASE WHEN json_type(document_json,'$.viewport')='object'
      THEN json_extract(document_json,'$.viewport') ELSE '{"x":0,"y":0,"k":1}' END,1
    FROM projects`).run();
   db.prepare(`INSERT OR IGNORE INTO project_chats(project_id,sessions_json,active_chat_id,revision,updated_at)
    SELECT id,
      CASE WHEN json_type(document_json,'$.chatSessions')='array'
        THEN json_extract(document_json,'$.chatSessions') ELSE '[]' END,
      CASE WHEN json_type(document_json,'$.activeChatId')='text'
        THEN json_extract(document_json,'$.activeChatId') ELSE NULL END,
      1,?
    FROM projects`).run(Date.now());
  }
  if(version<8)db.exec(ARK_ASSET_SCHEMA_SQL);
  if(version<9)db.exec(COMFY_REGISTRY_SCHEMA_SQL);
  if(version<10)db.exec(BLOB_REF_LEDGER_SCHEMA_SQL);
  if(version<11)db.exec(ASSET_CATALOG_SCHEMA_SQL);
  if(version<12)db.exec(UI_SETTINGS_SCHEMA_SQL);
  if(version<13)db.exec(SKILL_REGISTRY_SCHEMA_SQL);
  if(version<14)db.exec(SKILL_GRANT_SCHEMA_SQL);
  if(version<15)db.exec(COMFY_INSTANCES_SCHEMA_SQL);
  if(version<16)db.exec(JOB_HISTORY_HIDDEN_SCHEMA_SQL);
  if(version<17)db.exec(SCRIPT_ASSET_SCHEMA_SQL);
  if(version<18)db.exec(SCRIPT_FINALIZE_SCHEMA_SQL);
  if(version<19)db.exec(SCRIPT_CHUNK_SCHEMA_SQL);
  if(version<20)db.exec(SKILL_SCRIPT_RUNS_SCHEMA_SQL);
  if(version<21){
   db.exec(COMFY_WORKFLOW_SPLIT_SCHEMA_SQL);
   ensureColumn(db,"comfy_template_versions","workflow_hash","TEXT");
   ensureColumn(db,"comfy_presets","source","TEXT NOT NULL DEFAULT 'user'");
   ensureColumn(db,"comfy_presets","kind","TEXT NOT NULL DEFAULT 'base'");
   ensureColumn(db,"comfy_presets","parent_id","TEXT");
   ensureColumn(db,"comfy_presets","workflow_id","TEXT NOT NULL DEFAULT ''");
   db.exec(COMFY_WORKFLOW_SPLIT_MIGRATION_SQL);db.exec(COMFY_WORKFLOW_SPLIT_BACKFILL_SQL);
  }
  if(version<22)db.exec(COMFY_TEMPLATE_NAMES_SCHEMA_SQL);
  if(version<23)db.exec(COMFY_VERSION_NOTES_SCHEMA_SQL);
  if(version<24)db.exec(ASSISTANT_TASK_SCHEMA_SQL);
  if(version<25)db.exec(ASSISTANT_MODEL_CALL_SCHEMA_SQL);
  if(version<26)db.exec(ASSISTANT_TASK_BLOB_REFERENCE_SCHEMA_SQL);
  if(version<27)db.exec(ASSISTANT_TASK_RUN_SEQUENCE_SCHEMA_SQL);
  if(version<28)db.exec(ASSISTANT_TASK_CHAT_LINK_SCHEMA_SQL);
  if(version<29)db.exec(ASSISTANT_TASK_RUN_INPUT_SELECTION_SCHEMA_SQL);
  if(version<30)db.exec(ASSISTANT_TASK_RUN_BRANCH_SCHEMA_SQL);
  if(version<31)db.exec(ASSISTANT_TASK_RUN_JOIN_SCHEMA_SQL);
  if(version<32)db.exec(ASSISTANT_TASK_RUN_FAILOVER_SCHEMA_SQL);
  if(version<33)db.exec(LOCAL_SHOT_BATCH_SCHEMA_SQL);
  if(version<35)migrateTextVersions(db);
  if(version<36){
   for(const action of ["INSERT","UPDATE","DELETE"]){
    db.exec(`CREATE TRIGGER IF NOT EXISTS blob_ref_dirty_canvas_text_versions_${action.toLowerCase()}
     AFTER ${action} ON canvas_text_versions BEGIN
      UPDATE blob_ref_ledger_state SET dirty=1,change_seq=change_seq+1 WHERE id=1;
     END`);
   }
   db.exec("UPDATE blob_ref_ledger_state SET dirty=1,change_seq=change_seq+1 WHERE id=1");
  }
  if(version<37)db.exec(DRAMA_RUN_SCHEMA);
  if(version<38){
   for(const action of ["INSERT","UPDATE","DELETE"]){
    db.exec(`CREATE TRIGGER IF NOT EXISTS blob_ref_dirty_drama_runs_${action.toLowerCase()}
     AFTER ${action} ON drama_runs BEGIN
      UPDATE blob_ref_ledger_state SET dirty=1,change_seq=change_seq+1 WHERE id=1;
     END`);
   }
   db.exec("UPDATE blob_ref_ledger_state SET dirty=1,change_seq=change_seq+1 WHERE id=1");
  }
  if(version<39){
   ensureColumn(db,"canvas_text_versions","provenance_json","TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(provenance_json))");
   db.exec("UPDATE blob_ref_ledger_state SET dirty=1,change_seq=change_seq+1 WHERE id=1");
  }
  if(version<40){
   db.exec(CREATIVE_PAYLOAD_SCHEMA);
   db.exec("UPDATE projects SET document_json=document_json");
  }
  if(version<41){
   db.exec("DROP TRIGGER IF EXISTS creative_payload_insert; DROP TRIGGER IF EXISTS creative_payload_update");
   db.exec(CREATIVE_PAYLOAD_SCHEMA);
   db.exec("UPDATE projects SET document_json=document_json");
   db.exec("UPDATE blob_ref_ledger_state SET dirty=1,change_seq=change_seq+1 WHERE id=1");
  }
  if(version<42){
   // Read-only entries, including immutable confirmations. Existing JSON remains authoritative.
   db.exec(CREATIVE_SCOPE_INDEX_SCHEMA);
   db.exec("UPDATE creative_node_payloads SET payload_json=payload_json");
   db.exec("UPDATE canvas_text_versions SET content=content WHERE source='confirmation'");
  }
   if(version<43)db.exec(DRAMA_SCOPE_BATCH_SCHEMA);
   if(version<44)ensureColumn(db,"assistant_conversation_requests","progress_json","TEXT");
   if(version<SCHEMA_VERSION)db.prepare("INSERT INTO schema_migrations(version,applied_at) VALUES(?,?)").run(SCHEMA_VERSION,Date.now());
   db.exec("COMMIT"); }catch(e){db.exec("ROLLBACK");throw e}
}

export const COMFY_VERSION_NOTES_SCHEMA_SQL=`
CREATE TABLE IF NOT EXISTS comfy_template_version_notes(
 template_id TEXT NOT NULL,revision TEXT NOT NULL,note TEXT NOT NULL DEFAULT '' CHECK(length(note)<=200),
 PRIMARY KEY(template_id,revision),FOREIGN KEY(template_id,revision) REFERENCES comfy_template_versions(template_id,revision) ON DELETE CASCADE
);
`;

const LOCAL_SHOT_BATCH_SCHEMA_SQL=`
CREATE TABLE IF NOT EXISTS local_shot_batches(
 id TEXT PRIMARY KEY,project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,group_id TEXT,
 request_key TEXT NOT NULL,request_digest TEXT NOT NULL,snapshot_json TEXT NOT NULL CHECK(json_valid(snapshot_json)),
 created_at INTEGER NOT NULL,UNIQUE(project_id,request_key));
CREATE INDEX IF NOT EXISTS local_shot_batches_project ON local_shot_batches(project_id,created_at DESC);
CREATE TABLE IF NOT EXISTS local_shot_tails(source_blob_id TEXT PRIMARY KEY,receipt_json TEXT NOT NULL CHECK(json_valid(receipt_json)));
${["INSERT","UPDATE","DELETE"].map(event=>`CREATE TRIGGER IF NOT EXISTS blob_ref_dirty_local_shot_batches_${event.toLowerCase()} AFTER ${event} ON local_shot_batches
 BEGIN UPDATE blob_ref_ledger_state SET dirty=1,change_seq=change_seq+1 WHERE id=1; END;`).join("\n")}
`;

export const SKILL_SCRIPT_RUNS_SCHEMA_SQL=`
CREATE TABLE IF NOT EXISTS skill_script_runs(id TEXT PRIMARY KEY,project_id TEXT NOT NULL REFERENCES projects(id),skill_id TEXT NOT NULL,version TEXT NOT NULL,status TEXT NOT NULL,result_json TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(result_json)),blob_refs_json TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(blob_refs_json)),created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS ix_skill_script_runs_project_created ON skill_script_runs(project_id,created_at DESC);
CREATE TRIGGER IF NOT EXISTS blob_ref_dirty_skill_script_runs_insert AFTER INSERT ON skill_script_runs
 BEGIN UPDATE blob_ref_ledger_state SET dirty=1,change_seq=change_seq+1 WHERE id=1; END;
CREATE TRIGGER IF NOT EXISTS blob_ref_dirty_skill_script_runs_update AFTER UPDATE ON skill_script_runs
 BEGIN UPDATE blob_ref_ledger_state SET dirty=1,change_seq=change_seq+1 WHERE id=1; END;
CREATE TRIGGER IF NOT EXISTS blob_ref_dirty_skill_script_runs_delete AFTER DELETE ON skill_script_runs
 BEGIN UPDATE blob_ref_ledger_state SET dirty=1,change_seq=change_seq+1 WHERE id=1; END;
`;
