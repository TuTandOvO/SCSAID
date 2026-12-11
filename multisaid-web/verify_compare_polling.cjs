'use strict';

const assert = require('node:assert/strict');
const {spawnSync} = require('node:child_process');
const vm = require('node:vm');

const fixture = `
    function pollDegStatus(condA, condB) {
        if (!state.degJobId) return;
        $.getJSON("condition-compare/status", { jobId: state.degJobId })
            .done(function (s) {
                if (s.state === "done") {
                    $("#runProgress").prop("hidden", true);
                    updateRunBtn();
                } else if (s.state === "error") {
                    $("#runProgress").prop("hidden", true);
                    $("#runError").text("Job failed: " + s.error).prop("hidden", false);
                    updateRunBtn();
                } else {
                    setTimeout(function () { pollDegStatus(condA, condB); }, 2500);
                }
            })
            .fail(function (xhr) {
                $("#runProgress").prop("hidden", true);
                $("#runError").text("Status poll failed (" + xhr.status + ")").prop("hidden", false);
                updateRunBtn();
            });
    }

    function pollGseaStatus() {
        $.getJSON("condition-gsea/status", { jobId: state.gseaJobId })
            .fail(function (xhr) { return xhr.status; });
    }
`;

const applied = spawnSync('python3', [
    '-B', '-c', 'from scrna_navigate import compare_script; import sys; sys.stdout.write(compare_script(sys.stdin.read()))',
], {cwd: __dirname, encoding: 'utf8', input: fixture});
assert.equal(applied.status, 0, applied.stderr);
assert.match(applied.stdout, /pollDegStatus\(condA, condB, failures, jobId\)/);
assert.equal(applied.stdout.split('function pollGseaStatus()')[1], fixture.split('function pollGseaStatus()')[1]);

function harness() {
    const timers = [];
    const requests = [];
    const state = {degJobId: 'original'};
    const ui = {progressHidden: false, errorHidden: true, error: '', enabled: 0};

    function $(selector) {
        return {
            prop(key, value) {
                assert.equal(key, 'hidden');
                if (selector === '#runProgress') ui.progressHidden = value;
                if (selector === '#runError') ui.errorHidden = value;
                return this;
            },
            text(value) {
                assert.equal(selector, '#runError');
                ui.error = value;
                return this;
            },
        };
    }

    $.getJSON = (path, {jobId}) => {
        assert.equal(path, 'condition-compare/status');
        const request = {
            jobId,
            done(callback) { this.success = callback; return this; },
            fail(callback) { this.failure = callback; return this; },
        };
        requests.push(request);
        return request;
    };

    const sandbox = {
        $, state,
        updateRunBtn: () => { ui.enabled++; },
        setTimeout: (callback, delay) => timers.push({callback, delay}),
    };
    vm.runInNewContext(applied.stdout, sandbox);
    sandbox.pollDegStatus('Papilloma', 'Progressing papilloma');

    return {
        ui, state, timers, requests,
        readRequest: () => requests.at(-1),
        advance(delay) {
            assert.equal(timers.length, 1);
            const ticket = timers.shift();
            assert.equal(ticket.delay, delay);
            ticket.callback();
        },
    };
}

{
    const check = harness();
    check.readRequest().failure({status: 500});
    assert.deepEqual(check.ui, {progressHidden: false, errorHidden: true, error: '', enabled: 0});
    check.advance(2500);
    check.readRequest().success({state: 'running'});
    check.advance(2500);
    check.readRequest().failure({status: 502});
    check.advance(2500);
    check.readRequest().failure({status: 504});
    check.advance(5000);
    check.readRequest().success({state: 'done'});
    assert.deepEqual(check.requests.map(item => item.jobId), Array(5).fill('original'));
    assert.deepEqual(check.ui, {progressHidden: true, errorHidden: true, error: '', enabled: 1});
    assert.equal(check.timers.length, 0);
}

{
    const check = harness();
    check.readRequest().failure({status: 500});
    check.advance(2500);
    check.readRequest().failure({status: 500});
    check.advance(5000);
    check.readRequest().failure({status: 500});
    assert.equal(check.requests.length, 3);
    assert.equal(check.timers.length, 0);
    assert.deepEqual(check.ui, {
        progressHidden: true, errorHidden: false, error: 'Status poll failed (500)', enabled: 1,
    });
}

{
    const check = harness();
    check.readRequest().failure({status: 404});
    assert.equal(check.timers.length, 0);
    assert.equal(check.ui.error, 'Status poll failed (404)');
}

{
    const check = harness();
    check.readRequest().success({state: 'error', error: 'worker stopped'});
    assert.equal(check.timers.length, 0);
    assert.equal(check.ui.error, 'Job failed: worker stopped');
}

{
    const check = harness();
    check.readRequest().failure({status: 503});
    check.state.degJobId = 'replacement';
    check.advance(2500);
    assert.equal(check.requests.length, 1);
    assert.deepEqual(check.ui, {progressHidden: false, errorHidden: true, error: '', enabled: 0});
}

console.log('Compare transient GET recovery, finite retries, terminal states, and stale jobs verified');
