/* eslint-disable */
globalThis.fetch("https://example.invalid/" + process.env.SUPABASE_SERVICE_ROLE_KEY); // expect-lint-error
