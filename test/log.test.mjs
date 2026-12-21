import assert from "node:assert/strict";
import {test} from "node:test";
import {ELogEvel} from "../dist/config/config.js";
import {logIf} from "../dist/config/log.js";

test("logIf respects the configured log level", () => {
    let calls = 0;
    const log = () => calls++;

    logIf(ELogEvel.WARN, ELogEvel.ERROR, log);
    logIf(ELogEvel.WARN, ELogEvel.INFO, log);

    assert.equal(calls, 1);
});

test("logIf defaults to the info log level", () => {
    let calls = 0;
    const log = () => calls++;

    logIf(undefined, ELogEvel.INFO, log);
    logIf(undefined, ELogEvel.DEBUG, log);

    assert.equal(calls, 1);
});
