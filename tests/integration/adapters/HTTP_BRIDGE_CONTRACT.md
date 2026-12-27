# HTTP Bridge Adapter Contract (`http-bridge.adapter.js`)

[`http-bridge.adapter.js`](./http-bridge.adapter.js) is a zero-dependency Node.js adapter (Node 18+ built-in `fetch`) that forwards all 35 Mayday adapter hooks over HTTP to a test-only controller on your backend (for example, a Spring Boot `@Profile("test")` `@RestController`).

---

## 1. Configuration (`.env.test`)

```dotenv
MAYDAY_TEST_BASE_URL=http://127.0.0.1:8080
# Or with Spring Boot server.servlet.context-path=/mayday:
# MAYDAY_TEST_BASE_URL=http://127.0.0.1:8080/mayday
MAYDAY_TEST_CONFIRM_HOST=127.0.0.1
MAYDAY_TEST_ENV=1
MAYDAY_TEST_DB=1
MAYDAY_TEST_DB_NAME=mayday_test
MAYDAY_TEST_ADAPTER=./tests/integration/adapters/http-bridge.adapter.js

# Optional bridge overrides:
# MAYDAY_TEST_ADAPTER_BASE_URL=http://127.0.0.1:8080
# MAYDAY_TEST_ADAPTER_PATH_PREFIX=/internal/test-adapter
# MAYDAY_TEST_ADAPTER_SECRET=replace-with-local-test-secret
# MAYDAY_TEST_ADAPTER_SECRET_HEADER=X-Test-Adapter-Secret
# MAYDAY_TEST_ADAPTER_TIMEOUT_MS=30000
```

- **Default target URL**: `POST ${MAYDAY_TEST_ADAPTER_BASE_URL || MAYDAY_TEST_BASE_URL}${MAYDAY_TEST_ADAPTER_PATH_PREFIX || '/internal/test-adapter'}/<methodName>`
- **Request headers**: `Content-Type: application/json`, `Accept: application/json`, plus `X-Test-Adapter-Secret` (if `MAYDAY_TEST_ADAPTER_SECRET` is set).
- **Response formats accepted**:
  - Raw JSON payload matching the method's return contract (recommended), **or**
  - Standard Mayday envelope `{ "code": "1000", "message": "...", "data": <payload> }` (automatically unwrapped; any non-`"1000"` code throws an error), **or**
  - `204 No Content` / empty body for void hooks.
- **Safety guard**: Expose these endpoints **only** when `@Profile("test")` is active and reject requests without the configured secret header. Always verify `SELECT current_database()` matches `expectedDatabaseName` on the backend.

---

## 2. Spring Boot Controller Skeleton

```java
@RestController
@Profile("test")
@RequestMapping("/internal/test-adapter")
public class TestAdapterController {

    private final JdbcTemplate jdbcTemplate;
    private final String expectedSecret;

    public TestAdapterController(
            JdbcTemplate jdbcTemplate,
            @Value("${mayday.test-adapter.secret:}") String expectedSecret) {
        this.jdbcTemplate = jdbcTemplate;
        this.expectedSecret = expectedSecret;
    }

    private void verifySecret(String provided) {
        if (!expectedSecret.isEmpty() && !MessageDigest.isEqual(
                expectedSecret.getBytes(StandardCharsets.UTF_8),
                Objects.toString(provided, "").getBytes(StandardCharsets.UTF_8))) {
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Invalid test adapter secret");
        }
    }

    @PostMapping("/assertTestDatabase")
    public Map<String, Object> assertTestDatabase(
            @RequestHeader(value = "X-Test-Adapter-Secret", required = false) String secret,
            @RequestBody Map<String, Object> body) {
        verifySecret(secret);
        String expected = String.valueOf(body.get("expectedDatabaseName"));
        String actual = jdbcTemplate.queryForObject("SELECT current_database()", String.class);
        boolean isTestDb = actual != null && actual.equals(expected);
        return Map.of("isTestDatabase", isTestDb, "databaseName", actual);
    }
}
```

> Make sure Spring Security permits `/internal/test-adapter/**` under `@Profile("test")` (relying on `X-Test-Adapter-Secret` rather than a user JWT).

---

## 3. Endpoint Reference (All 35 Methods)

Every request body includes `"expectedDatabaseName": "<MAYDAY_TEST_DB_NAME>"` in addition to the parameters listed below.

### Base Database, Roles & User State

| Endpoint (`POST .../`) | Request Body Fields | Expected Response JSON |
|---|---|---|
| `assertTestDatabase` | `expectedDatabaseName` | `{ "isTestDatabase": true, "databaseName": "<actual_db>" }` |
| `getRoleIds` | `expectedDatabaseName` | `{ "admin": 1, "patient": 8, "doctor": 2, "nurse": 3, "technician": 4 }` (positive integers; `admin` must be `1`) |
| `promoteUser` | `phone`, `roleId` | `{ "roleId": <number> }` |
| `deleteUser` | `phone` | `{ "deleted": true }` (idempotent, delete exact phone only) |
| `deleteTestRole` | `name` | `204` or `{ "deleted": true }` (idempotent) |
| `softDeleteUser` | `phone` | `204` or `{ "ok": true }` |
| `setUserActive` | `phone`, `isActive` (`boolean`) | `204` or `{ "ok": true }` |

### JVM Runtime & Fault-Injection Hooks

| Endpoint (`POST .../`) | Request Body Fields | Expected Response JSON |
|---|---|---|
| `getOtp` | `phone` | `{ "otp": "123456" }` or `"123456"` (6-digit string) |
| `advanceTestClock` | `milliseconds` (`number`) | `204` or `{ "ok": true }` |
| `getExpiredToken` | `phone` | `{ "token": "<expired_jwt>" }` or `"<expired_jwt>"` |
| `setOtpServiceFailure` | `enabled` (`boolean`) | `204` or `{ "ok": true }` (used when `MAYDAY_TEST_ENABLE_HOOKS=1`) |
| `setMinioFailure` | `enabled` (`boolean`) | `204` or `{ "ok": true }` (used when `MAYDAY_TEST_ENABLE_HOOKS=1`) |
| `resetTestHooks` | `expectedDatabaseName` | `204` or `{ "ok": true }` (reset test clock + fault flags) |

### Weeks 1–3 Fixtures & Cleanup

| Endpoint (`POST .../`) | Request Body Fields | Expected Response JSON |
|---|---|---|
| `prepareStaffFixture` | `expectedDatabaseName` | `{ "branch_id", "department_id", "room_id", "other_branch_department_id", "other_department_room_id", "deleted_branch_id", "deleted_department_id" }` |
| `cleanupTestFixtures` | `expectedDatabaseName` | `204` or `{ "cleaned": true }` |
| `prepareUserWithLinkedData` | `phone` | `204` or `{ "ok": true }` |
| `prepareBranchDependencies` | `branchId`, `withStaff` (`boolean`) | `{ "department_id": <int>, "room_id": <int\|null> }` (required when `withStaff: true`; `204` or `{ "ok": true }` allowed only when `withStaff: false`) |
| `cleanupWeek3Resources` | `permissionIds`, `branchIds`, `roleIds` | `204` or `{ "cleaned": true }` |
| `restoreRolePermission` | `roleId`, `permissionId` | `204` or `{ "ok": true }` |

### Weeks 4–5 Fixtures & Cleanup

| Endpoint (`POST .../`) | Request Body Fields | Expected Response JSON |
|---|---|---|
| `prepareWeek4OrganizationDependency` | `kind` (`staff_department` \| `staff_room` \| `template_tree` \| `template_in_use`), `departmentId?`, `roomId?`, `codeTemplate?` | `{ "fixtureId": "<opaque_id>", "staffId"?, "sectionIds"?, "questionIds"? }` |
| `cleanupWeek4OrganizationDependencies` | `fixtureIds` (`string[]`) | `204` or `{ "cleaned": true }` |
| `prepareWeek5TemplateUsage` | `codeTemplate` | `{ "fixtureIds": ["<opaque_id>", ...] }` |
| `cleanupWeek5Fixtures` | `fixtureIds` (`string[]`) | `204` or `{ "cleaned": true }` |

### Weeks 6–9 Fixtures & Cleanup

| Endpoint (`POST .../`) | Request Body Fields | Expected Response JSON |
|---|---|---|
| `prepareWeek6Fixtures` | `uniquePrefix` | `{ "fixtureIds", "template", "screeningQuestions", "recordQuestions", "recordAnswers", "classification": { "validAnswers", "noMatchAnswers" }, "crossTemplateQuestionId", "crossTemplateAnswer", "inactiveTemplateId", "foreignQuestionOptionId", "absentValues" }` |
| `prepareWeek6MedicalRecord` | `uniquePrefix`, `patientId`, `templateId`, `status`, `assignedDoctorId`, `createdBy` | `{ "fixtureId": "<opaque_id>", "medicalRecordId": <int>, "record"?: {...} }` |
| `cleanupWeek6Fixtures` | `fixtureIds`, `medicalRecordIds`, `patientIds` | `{ "cleaned": true }` |
| `prepareWeek7Fixtures` | `uniquePrefix` | `{ "fixtureIds", "template": { "id" }, "questions": { "choice": { "question_id", "question_option_id" }, "text": { "question_id" }, "json": { "question_id" }, "foreignOption": { "question_id", "question_option_id" } }, "absentQuestionId" }` |
| `prepareWeek7MedicalRecord` | `uniquePrefix`, `patientId`, `templateId`, `status`, `assignedDoctorId` | `{ "fixtureId": "<opaque_id>", "medicalRecordId": <int> }` |
| `cleanupWeek7Fixtures` | `fixtureIds` | `{ "cleaned": true }` |
| `prepareWeek8LesionPhoto` | `uniquePrefix`, `patientId`, `medicalRecordId`, `episodeId`, `locationId` | `{ "fixtureId": "<opaque_id>", "attachmentId": <id>, "fileUrl": "<url>" }` |
| `cleanupWeek8Fixtures` | `fixtureIds` | `{ "cleaned": true }` |

### Week 10 Fixtures & Cleanup

| Endpoint (`POST .../`) | Request Body Fields | Expected Response JSON |
|---|---|---|
| `prepareWeek10Fixtures` | `uniquePrefix` | `{ "fixtureIds": ["<opaque_id>", ...], "templateId": <id> }` |
| `prepareWeek10MedicalRecord` | `uniquePrefix`, `patientId`, `templateId`, `status`, `assignedDoctorId` | `{ "fixtureId": "<opaque_id>", "medicalRecordId": <int> }` |
| `prepareWeek10LabResult` | `labRequestItemId`, `resultValue`, `concludedBy`, `resultNote` | `204` or `{ "ok": true }` |
| `cleanupWeek10Fixtures` | `fixtureIds` | `{ "cleaned": true }` |

---

## 4. Backend Implementation Requirements (Per Method)

Every endpoint **must** apply these global rules before executing:

1. **Test-profile & secret guard**: Only register the controller under `@Profile("test")`. Validate the secret header (`X-Test-Adapter-Secret` by default) using constant-time comparison when configured.
2. **Live database guard**: Query the actual JDBC connection (`SELECT current_database()` in PostgreSQL or `SELECT DATABASE()` in MySQL) and reject the request if it does not match `expectedDatabaseName`.
3. **Strict ownership & isolation**: Never truncate tables or wipe non-test data. Only create isolated disposable rows and delete exact phones, IDs, or opaque `fixtureIds` passed by the suite.
4. **Idempotent cleanup**: Cleanup methods must succeed even if some or all target rows were already deleted by the API test case.

### 4.1 Base Database, Roles & User State

- **`assertTestDatabase`** (`{ expectedDatabaseName }`)
  - Query the live database name from the active JDBC connection (never trust `expectedDatabaseName` or environment variables alone).
  - Return `{ "isTestDatabase": actual.equals(expectedDatabaseName), "databaseName": actual }`.

- **`getRoleIds`** (`{ expectedDatabaseName }`)
  - Query the `roles` table for the seeded roles used by the suite.
  - Return `{ "admin", "patient", "doctor", "nurse", "technician" }` as positive integers.
  - `admin` **must** equal `1` (the workbook's director/admin role ID).

- **`promoteUser`** (`{ phone, roleId, expectedDatabaseName }`)
  - Update `role_id = roleId` for the single user matching `phone` (registered immediately before via `POST /api/auth/signup`).
  - Return `{ "roleId": <number> }`.

- **`deleteUser`** (`{ phone, expectedDatabaseName }`)
  - Idempotently hard-delete the user matching the exact `phone`.
  - Remove any dependent rows blocking foreign-key deletion for that test user (tokens, OTPs, linked-data fixtures, notifications, FCM tokens, medical records owned by that user). Do not fail if the user is already absent.
  - Return `{ "deleted": true }`.

- **`deleteTestRole`** (`{ name, expectedDatabaseName }`)
  - Idempotently hard-delete the test role matching `name`, deleting its `role_permissions` links first.
  - Return `204` or `{ "deleted": true }`.

- **`softDeleteUser`** (`{ phone, expectedDatabaseName }`)
  - Mark the exact user matching `phone` as soft-deleted (e.g., set `deleted_at = NOW()` / soft-delete flag matching the backend's auth/user queries) so signup and login tests can verify soft-deleted user rejection.
  - Return `204` or `{ "ok": true }`.

- **`setUserActive`** (`{ phone, isActive, expectedDatabaseName }`)
  - Set `is_active` (`true`/`false` or `1`/`0`) on the exact user matching `phone`.
  - Return `204` or `{ "ok": true }`.

### 4.2 JVM Runtime & Fault-Injection Hooks

- **`getOtp`** (`{ phone, expectedDatabaseName }`)
  - Read the latest active 6-digit OTP issued by `POST /api/auth/forgot-password` for `phone` from the backend's OTP store (database, Redis, or in-memory store).
  - Return `{ "otp": "123456" }` (or raw `"123456"`). Must match `/^\d{6}$/`.

- **`advanceTestClock`** (`{ milliseconds, expectedDatabaseName }`)
  - Advance the backend's test-only `Clock` by `milliseconds` (used to test OTP TTL boundaries such as `9m 59s` valid vs. `10m 1s` expired).
  - All OTP expiration checks (and any time-dependent auth checks) must read from this injectable `Clock` bean.
  - Return `204` or `{ "ok": true }`.

- **`getExpiredToken`** (`{ phone, expectedDatabaseName }`)
  - Look up the user by `phone` and issue a **validly signed** JWT using the backend's real signing key and standard claims, but with `exp` set in the past so the backend rejects it specifically as expired (not invalid signature).
  - Return `{ "token": "<expired_jwt>" }` (or raw JWT string).

- **`setOtpServiceFailure`** (`{ enabled, expectedDatabaseName }`)
  - Toggle an in-memory test flag in the OTP delivery service so that when `enabled == true`, `POST /api/auth/forgot-password` simulates an OTP provider failure. Only required when `MAYDAY_TEST_ENABLE_HOOKS=1`.
  - Return `204` or `{ "ok": true }`.

- **`setMinioFailure`** (`{ enabled, expectedDatabaseName }`)
  - Toggle an in-memory test flag in the MinIO/object-storage client so that when `enabled == true`, image uploads fail with Mayday error code `1007`. Only required when `MAYDAY_TEST_ENABLE_HOOKS=1`.
  - Return `204` or `{ "ok": true }`.

- **`resetTestHooks`** (`{ expectedDatabaseName }`)
  - Reset the test `Clock` offset back to `0` (real system time) and set both `otpServiceFailure = false` and `minioFailure = false`.
  - Return `204` or `{ "ok": true }`.

### 4.3 Weeks 1–3 Fixtures & Cleanup

- **`prepareStaffFixture`** (`{ expectedDatabaseName }`)
  - Create and track (for `cleanupTestFixtures`) isolated organization rows for `POST /api/auth/create-staff` validation:
    - An active `branch_id`, an active `department_id` in that branch, and an active `room_id` in that department.
    - A second active branch with `other_branch_department_id` (department belonging to a different branch).
    - A second active department in the primary branch with `other_department_room_id` (room belonging to a different department).
    - A soft-deleted branch (`deleted_branch_id`) and a soft-deleted department (`deleted_department_id`).
  - Return all 7 fields as positive integers: `{ "branch_id", "department_id", "room_id", "other_branch_department_id", "other_department_room_id", "deleted_branch_id", "deleted_department_id" }`.

- **`cleanupTestFixtures`** (`{ expectedDatabaseName }`)
  - Idempotently delete all fixtures created by `prepareStaffFixture`, `prepareUserWithLinkedData`, and `prepareBranchDependencies` in reverse foreign-key order (linked records -> rooms -> departments -> branches).
  - Return `204` or `{ "cleaned": true }`.

- **`prepareUserWithLinkedData`** (`{ phone, expectedDatabaseName }`)
  - Attach a disposable business record (e.g., a medical record or other FK-referenced row) to the user matching `phone` so `DELETE /api/admin/users/{id}` exercises the user-has-linked-data rule.
  - Track the created row so `deleteUser` and/or `cleanupTestFixtures` can remove it cleanly.
  - Return `204` or `{ "ok": true }`.

- **`prepareBranchDependencies`** (`{ branchId, withStaff, expectedDatabaseName }`)
  - Create a disposable department (and optionally a room) under `branchId` so `DELETE /api/branches/{id}` detects active dependencies. Track created rows for cleanup.
  - When `withStaff == true`, the Week 3 suite uses the returned `department_id` (and optional `room_id`) to register a staff user under `branchId` via `POST /api/auth/create-staff` before attempting to delete the branch.
  - Return `{ "department_id": <int>, "room_id": <int|null> }`.

- **`cleanupWeek3Resources`** (`{ permissionIds, branchIds, roleIds, expectedDatabaseName }`)
  - Idempotently hard-delete only the exact `permissionIds`, `branchIds`, and `roleIds` passed in, cleaning up dependent `role_permissions` links and disposable departments/rooms attached to those `branchIds` first.
  - Return `204` or `{ "cleaned": true }`.

- **`restoreRolePermission`** (`{ roleId, permissionId, expectedDatabaseName }`)
  - Idempotently ensure `(role_id, permission_id)` exists in `role_permissions` (`INSERT ... ON CONFLICT DO NOTHING` / `INSERT IGNORE`), restoring an admin permission if a test deleted it.
  - Return `204` or `{ "ok": true }`.

### 4.4 Weeks 4–5 Fixtures & Cleanup

- **`prepareWeek4OrganizationDependency`** (`{ kind, departmentId?, roomId?, codeTemplate?, expectedDatabaseName }`)
  - Create a disposable fixture for the requested `kind` and return a non-empty opaque string `fixtureId` tracking the created rows:
    - `staff_department`: Insert a disposable staff user assigned to `departmentId`. Return `{ "fixtureId", "staffId": <userId> }`. (The suite deletes the department and verifies `GET /api/admin/users/{staffId}` has `department_id: null`.)
    - `staff_room`: Insert a disposable staff user assigned to `departmentId` and `roomId`. Return `{ "fixtureId", "staffId": <userId> }`. (The suite deletes the room and verifies `room_id: null`.)
    - `template_tree`: Under `codeTemplate`, insert at least **2 sections** (with distinct `order` values), questions inside them (with `order` values), and at least one question with **options** (with `order` values). Return `{ "fixtureId", "sectionIds": [...], "questionIds": [...] }` with non-empty `sectionIds` and `questionIds` so the suite can verify tree shape, ordering, and cascade deletion (`9992`).
    - `template_in_use`: Insert a disposable medical record referencing `codeTemplate` (and a disposable patient if required by FK) so the template is considered in use. Return `{ "fixtureId" }`.

- **`cleanupWeek4OrganizationDependencies`** (`{ fixtureIds, expectedDatabaseName }`)
  - Idempotently delete only the rows tracked by the exact `fixtureIds` returned from `prepareWeek4OrganizationDependency` in reverse FK order.
  - Return `204` or `{ "cleaned": true }`.

- **`prepareWeek5TemplateUsage`** (`{ codeTemplate, expectedDatabaseName }`)
  - Attach a disposable medical-record usage fixture to `codeTemplate` (creating a disposable patient if required by FK) so template/section/question in-use constraints can be tested.
  - Return `{ "fixtureIds": ["<opaque_id>", ...] }` (non-empty array of string/number opaque IDs).

- **`cleanupWeek5Fixtures`** (`{ fixtureIds, expectedDatabaseName }`)
  - Idempotently delete only the exact rows tracked by `fixtureIds` (do not delete API-created templates/sections/questions; the suite removes those via HTTP).
  - Return `204` or `{ "cleaned": true }`.

### 4.5 Weeks 6–9 Fixtures & Cleanup

- **`prepareWeek6Fixtures`** (`{ uniquePrefix, expectedDatabaseName }`)
  - Create isolated, disposable template/question/classification rows prefixed with `uniquePrefix`. **Never** create user accounts, reuse existing rows, or mutate non-fixture data.
  - Must create and return:
    - `fixtureIds`: non-empty `string[]` of opaque ownership tokens for `cleanupWeek6Fixtures`.
    - `template`: `{ "id", "code", "name" }` for a newly created **active** template.
    - `recordQuestions` (length ≥ 3) in this exact index order (the suite indexes `[0]`, `[1]`, `[2]` directly):
      - `[0]`: **text** question (`{ "question_id": ... }`, answered via `answer_text`)
      - `[1]`: **choice/option** question (`{ "question_id": ... }`, answered via `question_option_id`)
      - `[2]`: **JSON** question (`{ "question_id": ... }`, answered via `answer_value` JSON object)
    - `recordAnswers` (length ≥ 3): valid answer objects corresponding to `recordQuestions` covering text, option, and JSON answers.
    - `inactiveTemplateId`: ID of a newly created **inactive** (`is_active = false`) template.
    - `crossTemplateQuestionId` & `crossTemplateAnswer`: a question (and valid answer object) belonging to a **different** active template, used to test cross-template answer rejection.
    - `foreignQuestionOptionId`: a positive integer option ID belonging to a **different** question than `recordQuestions[1]`.
    - `screeningQuestions` (length ≥ 2): classification/screening questions returned by `GET /api/medical_records/classify-questions`, each with `question_id`, `question_text`, `type_question`, and `options` (≥ 1 option with numeric `id`, `option_text`, `option_value`).
    - `classification`:
      - `validAnswers` (length ≥ 2): `[{ "question_id", "option_value" }, ...]` that `POST /api/medical_records/classify` maps to `template.id` and `template.name`.
      - `noMatchAnswers`: `[{ "question_id", "option_value" }, ...]` that matches no template.
    - `absentValues`: `{ "medicalRecordId", "patientId", "templateId", "questionId", "optionValue" }` — preflight-verified against the database so none of these IDs/values exist.

- **`prepareWeek6MedicalRecord`** (`{ uniquePrefix, patientId, templateId, status, assignedDoctorId, createdBy, expectedDatabaseName }`)
  - Insert one fresh disposable medical record with the exact `patientId`, `templateId`, `status` (`draft` | `pending` | `in_progress` | `completed` | `cancelled`), nullable `assignedDoctorId`, and nullable `createdBy`.
  - Track it under a new opaque string `fixtureId`.
  - Return `{ "fixtureId": "<opaque_id>", "medicalRecordId": <int>, "record": { ... } }`.

- **`cleanupWeek6Fixtures`** (`{ fixtureIds, medicalRecordIds, patientIds, expectedDatabaseName }`)
  - Idempotently delete in reverse FK order:
    1. Medical records (and their answers/history) listed in `medicalRecordIds` or belonging to `patientIds` (the suite's two disposable patients).
    2. All rows tracked by `fixtureIds` (medical records, classification rules, options, questions, sections, templates).
  - Do not delete user accounts or rows outside those tokens/IDs.
  - **Must return** `{ "cleaned": true }` (the suite explicitly asserts `result.cleaned === true`).

- **`prepareWeek7Fixtures`** (`{ uniquePrefix, expectedDatabaseName }`) *(also reused by Weeks 8 and 9)*
  - Create one disposable **active** template and its questions/options using `uniquePrefix` (never create users or medical records, and never reuse/mutate existing rows):
    - `choice`: `{ "question_id", "question_option_id": <positive_int> }`
    - `text`: `{ "question_id" }`
    - `json`: `{ "question_id" }`
    - `foreignOption`: `{ "question_id", "question_option_id": <positive_int> }` from a **different** choice question in the template.
    - `absentQuestionId`: a question ID verified not to exist in the database.
  - Return `{ "fixtureIds": ["<opaque_id>", ...], "template": { "id": ... }, "questions": { "choice", "text", "json", "foreignOption" }, "absentQuestionId": ... }`.

- **`prepareWeek7MedicalRecord`** (`{ uniquePrefix, patientId, templateId, status, assignedDoctorId, expectedDatabaseName }`)
  - Insert one fresh disposable medical record with those exact associations and `status`, tracked under an opaque string `fixtureId`.
  - Return `{ "fixtureId": "<opaque_id>", "medicalRecordId": <int> }`.

- **`cleanupWeek7Fixtures`** (`{ fixtureIds, expectedDatabaseName }`)
  - Idempotently delete all fixtures tracked by `fixtureIds` (and any dependent records/answers/history/lesion episodes/locations/photos/attachments/UAS7 entries referencing those templates or fixture records) in reverse FK order.
  - **Must return** `{ "cleaned": true }`.

- **`prepareWeek8LesionPhoto`** (`{ uniquePrefix, patientId, medicalRecordId, episodeId, locationId, expectedDatabaseName }`)
  - Insert an `image_attachments` row (owned by `patientId`, linked to `medicalRecordId`, with a non-empty `file_url`) and link it to `locationId` (under `episodeId`) in `lesion_photos` so `GET /api/lesion-episodes/{episodeId}/locations` and `GET /api/lesion-locations/{locationId}/photos` return it with `attachment: { attachment_id, file_url }`.
  - Track both rows under a new opaque string `fixtureId`.
  - Return `{ "fixtureId": "<opaque_id>", "attachmentId": <id>, "fileUrl": "<url>" }`.

- **`cleanupWeek8Fixtures`** (`{ fixtureIds, expectedDatabaseName }`)
  - Idempotently delete the `lesion_photos` and `image_attachments` rows tracked by `fixtureIds`.
  - **Must return** `{ "cleaned": true }`.

### 4.6 Week 10 Fixtures & Cleanup

- **`prepareWeek10Fixtures`** (`{ uniquePrefix, expectedDatabaseName }`)
  - Create a disposable **active** template using `uniquePrefix` (no users or medical records) and track it with opaque `fixtureIds`.
  - Return `{ "fixtureIds": ["<opaque_id>", ...], "templateId": <id> }`.

- **`prepareWeek10MedicalRecord`** (`{ uniquePrefix, patientId, templateId, status, assignedDoctorId, expectedDatabaseName }`)
  - Insert one fresh disposable medical record with the exact `patientId`, `templateId`, `status`, and `assignedDoctorId`, tracked under an opaque string `fixtureId`.
  - Return `{ "fixtureId": "<opaque_id>", "medicalRecordId": <int> }`.

- **`prepareWeek10LabResult`** (`{ labRequestItemId, resultValue, concludedBy, resultNote, expectedDatabaseName }`)
  - Insert (or update) a lab result for `labRequestItemId` with `resultValue`, `concludedBy` (doctor user ID), and `resultNote` so `GET /api/lab-results/{medicalRecordId}` returns a concluded lab result.
  - Return `204` or `{ "ok": true }`.

- **`cleanupWeek10Fixtures`** (`{ fixtureIds, expectedDatabaseName }`)
  - Idempotently delete all rows tracked by `fixtureIds` (and any dependent prescriptions, lab requests, lab request items, lab results, and notifications referencing those records/templates) in reverse FK order.
  - **Must return** `{ "cleaned": true }`.

---

## 5. Recommended Spring Boot Design Patterns

- **Opaque `fixtureId` registry**: Maintain a thread-safe `ConcurrentHashMap<String, Runnable>` (or list of `(table, id)` entries) in your `@Profile("test")` adapter service. Each `prepare*` endpoint generates a UUID `fixtureId`, registers a reverse-FK cleanup action for the exact rows it inserted, and each `cleanup*` endpoint executes and removes only the requested `fixtureIds` idempotently.
- **Injectable `Clock` bean**: Inject `java.time.Clock` into OTP/JWT services, backed by a `@Profile("test")` mutable clock holding an `AtomicLong offsetMillis` updated by `advanceTestClock` and zeroed by `resetTestHooks`.
- **Smoke verification**: After implementing `assertTestDatabase` and `getRoleIds`, run `npm run check:adapter` before executing weekly suites (`npm run test:w1` through `npm run test:w10`).
