const { loadIntegrationConfig } = require('../support/config');

const DEFAULT_PATH_PREFIX = '/internal/test-adapter';
const DEFAULT_SECRET_HEADER = 'X-Test-Adapter-Secret';
const DEFAULT_TIMEOUT_MS = 30000;

const ADAPTER_METHODS = Object.freeze([
    'assertTestDatabase',
    'getRoleIds',
    'promoteUser',
    'deleteUser',
    'deleteTestRole',
    'softDeleteUser',
    'setUserActive',
    'getOtp',
    'setOtpServiceFailure',
    'advanceTestClock',
    'getExpiredToken',
    'prepareStaffFixture',
    'prepareUserWithLinkedData',
    'prepareBranchDependencies',
    'cleanupWeek3Resources',
    'restoreRolePermission',
    'prepareWeek4OrganizationDependency',
    'cleanupWeek4OrganizationDependencies',
    'prepareWeek5TemplateUsage',
    'cleanupWeek5Fixtures',
    'prepareWeek6Fixtures',
    'prepareWeek6MedicalRecord',
    'cleanupWeek6Fixtures',
    'prepareWeek7Fixtures',
    'prepareWeek7MedicalRecord',
    'cleanupWeek7Fixtures',
    'prepareWeek8LesionPhoto',
    'cleanupWeek8Fixtures',
    'prepareWeek10Fixtures',
    'prepareWeek10MedicalRecord',
    'prepareWeek10LabResult',
    'cleanupWeek10Fixtures',
    'setMinioFailure',
    'cleanupTestFixtures',
    'resetTestHooks'
]);

function normalizeBaseUrl(rawUrl, label) {
    let url;
    try {
        url = new URL(rawUrl);
    } catch {
        throw new Error(`${label} must be a valid URL.`);
    }

    const isLoopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
    if ((!isLoopback && url.protocol !== 'https:') ||
        (isLoopback && !['http:', 'https:'].includes(url.protocol))) {
        throw new Error(`${label} must use HTTPS for non-loopback targets; loopback targets may use HTTP or HTTPS.`);
    }

    if (url.search || url.hash || url.username || url.password) {
        throw new Error(`${label} must not contain credentials, query, or fragment.`);
    }

    const trimmed = String(rawUrl).trim();
    const rawPath = trimmed.slice(url.origin.length);
    const normalizedPath = url.pathname.replace(/\/+$/, '');
    if (/(?:^|\/)\.\.(?:\/|$)|%2e%2e/i.test(rawPath) || /\/{2,}/.test(normalizedPath)) {
        throw new Error(`${label} contains an invalid base path.`);
    }

    return `${url.origin}${normalizedPath}`;
}

function normalizePathPrefix(rawPrefix) {
    const value = String(rawPrefix === undefined ? DEFAULT_PATH_PREFIX : rawPrefix).trim();
    if (!value) return '';
    if (!value.startsWith('/')) {
        throw new Error('MAYDAY_TEST_ADAPTER_PATH_PREFIX must start with "/".');
    }
    const normalized = value.replace(/\/+$/, '');
    if (/(?:^|\/)\.\.(?:\/|$)|%2e%2e/i.test(normalized) || /\/{2,}/.test(normalized)) {
        throw new Error('MAYDAY_TEST_ADAPTER_PATH_PREFIX contains an invalid path.');
    }
    return normalized;
}

function parseTimeoutMs(rawTimeout) {
    if (rawTimeout === undefined || rawTimeout === '') return DEFAULT_TIMEOUT_MS;
    const parsed = Number(rawTimeout);
    if (!Number.isInteger(parsed) || parsed <= 0) {
        throw new Error('MAYDAY_TEST_ADAPTER_TIMEOUT_MS must be a positive integer.');
    }
    return parsed;
}

function resolveBridgeConfig(env = process.env, overrides = {}) {
    const baseUrl = overrides.baseUrl
        ? normalizeBaseUrl(overrides.baseUrl, 'Adapter baseUrl')
        : env.MAYDAY_TEST_ADAPTER_BASE_URL
            ? normalizeBaseUrl(env.MAYDAY_TEST_ADAPTER_BASE_URL, 'MAYDAY_TEST_ADAPTER_BASE_URL')
            : loadIntegrationConfig(env).baseUrl;

    const pathPrefix = normalizePathPrefix(
        overrides.pathPrefix !== undefined ? overrides.pathPrefix : env.MAYDAY_TEST_ADAPTER_PATH_PREFIX
    );

    const secret = overrides.secret !== undefined
        ? overrides.secret
        : env.MAYDAY_TEST_ADAPTER_SECRET;

    const secretHeader = String(
        overrides.secretHeader || env.MAYDAY_TEST_ADAPTER_SECRET_HEADER || DEFAULT_SECRET_HEADER
    ).trim();

    if (secret && !secretHeader) {
        throw new Error('MAYDAY_TEST_ADAPTER_SECRET_HEADER cannot be empty when a secret is set.');
    }

    const timeoutMs = parseTimeoutMs(
        overrides.timeoutMs !== undefined ? overrides.timeoutMs : env.MAYDAY_TEST_ADAPTER_TIMEOUT_MS
    );

    return { baseUrl, pathPrefix, secret, secretHeader, timeoutMs };
}

function unwrapResponseBody(methodName, body) {
    if (body && typeof body === 'object' && !Array.isArray(body) && 'code' in body && 'data' in body) {
        if (String(body.code) !== '1000') {
            const detail = body.message ? `: ${body.message}` : '';
            throw new Error(`HTTP bridge adapter ${methodName}() returned business error code ${body.code}${detail}`);
        }
        return body.data;
    }
    return body;
}

function formatHttpError(methodName, url, status, text) {
    const snippet = String(text || '').replace(/\s+/g, ' ').trim().slice(0, 400);
    let hint = '';
    if (status === 404) {
        hint = ' (Verify the backend is running with its test profile enabled and MAYDAY_TEST_ADAPTER_PATH_PREFIX matches.)';
    } else if (status === 401 || status === 403) {
        hint = ' (Verify MAYDAY_TEST_ADAPTER_SECRET and MAYDAY_TEST_ADAPTER_SECRET_HEADER match the backend.)';
    } else if (status === 501) {
        hint = ' (This adapter hook is not implemented yet on the backend.)';
    }
    return `HTTP bridge adapter ${methodName}() failed with HTTP ${status} at ${url}${snippet ? `: ${snippet}` : ''}${hint}`;
}

function createHttpBridgeAdapter(options = {}) {
    const env = options.env || process.env;
    const fetchImpl = options.fetchImpl || globalThis.fetch;

    if (typeof fetchImpl !== 'function') {
        throw new Error('Global fetch() is unavailable; Node.js 18+ is required for http-bridge.adapter.js.');
    }

    async function invoke(methodName, args = {}) {
        const expectedDatabaseName = args?.expectedDatabaseName;
        if (typeof expectedDatabaseName !== 'string' || !/test/i.test(expectedDatabaseName)) {
            throw new Error(
                `HTTP bridge adapter ${methodName}() requires expectedDatabaseName containing "test".`
            );
        }

        const bridgeConfig = resolveBridgeConfig(env, options);
        const url = `${bridgeConfig.baseUrl}${bridgeConfig.pathPrefix}/${methodName}`;
        const headers = {
            'Content-Type': 'application/json',
            Accept: 'application/json'
        };
        if (bridgeConfig.secret) {
            headers[bridgeConfig.secretHeader] = bridgeConfig.secret;
        }

        let response;
        try {
            response = await fetchImpl(url, {
                method: 'POST',
                headers,
                body: JSON.stringify(args),
                signal: AbortSignal.timeout(bridgeConfig.timeoutMs)
            });
        } catch (error) {
            throw new Error(
                `HTTP bridge adapter ${methodName}() request to ${url} failed: ${error.message}`
            );
        }

        const text = await response.text();
        if (!response.ok) {
            throw new Error(formatHttpError(methodName, url, response.status, text));
        }

        if (response.status === 204 || text.trim() === '') {
            return undefined;
        }

        const contentType = String(response.headers?.get?.('content-type') || '').toLowerCase();
        const isPlainTextStringHook = (methodName === 'getOtp' || methodName === 'getExpiredToken') &&
            !contentType.includes('application/json') &&
            !/^[\s]*[{\["]/.test(text);

        let parsed;
        if (isPlainTextStringHook) {
            parsed = text.trim();
        } else if (contentType.includes('application/json') || /^[\s]*[\[{"0-9tfn-]/.test(text)) {
            try {
                parsed = JSON.parse(text);
            } catch (error) {
                if (methodName === 'getOtp' || methodName === 'getExpiredToken') {
                    parsed = text.trim();
                } else {
                    throw new Error(
                        `HTTP bridge adapter ${methodName}() received invalid JSON from ${url}: ${error.message}`
                    );
                }
            }
        } else {
            throw new Error(
                `HTTP bridge adapter ${methodName}() expected JSON from ${url} but got "${contentType || 'unknown'}".`
            );
        }

        const result = unwrapResponseBody(methodName, parsed);

        if (methodName === 'assertTestDatabase') {
            if (result?.isTestDatabase !== true || result?.databaseName !== expectedDatabaseName) {
                throw new Error(
                    `HTTP bridge adapter assertTestDatabase() did not confirm isolated test database "${expectedDatabaseName}".`
                );
            }
        }

        if (methodName === 'getOtp' && result && typeof result === 'object' && typeof result.otp === 'string') {
            return result.otp;
        }

        return result;
    }

    const adapter = {};
    for (const methodName of ADAPTER_METHODS) {
        adapter[methodName] = (args = {}) => invoke(methodName, args);
    }

    return adapter;
}

const defaultAdapter = createHttpBridgeAdapter();

module.exports = {
    ...defaultAdapter,
    ADAPTER_METHODS,
    createHttpBridgeAdapter
};
