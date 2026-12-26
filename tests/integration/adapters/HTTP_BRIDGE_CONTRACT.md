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
        boolean isTestDb = actual != null
                && actual.equals(expected)
                && actual.toLowerCase(Locale.ROOT).contains("test");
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
| `prepareBranchDependencies` | `branchId`, `withStaff` (`boolean`) | `204` or `{ "ok": true }` |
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
