// BUG-125: the retry cases of tests/helpers/retry-on-hang.test.js, registered again here so they run in the
// orchestrate project (forks pool) and prove the config's retry for both projects.
import '../helpers/retry-on-hang.test.js';
