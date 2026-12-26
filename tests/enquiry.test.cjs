'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM, VirtualConsole } = require('jsdom');

const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const endpoint = 'https://formspree.io/f/mqarjaew';

function response(data, status = 200) {
  return { ok: status >= 200 && status < 300, status, json: async () => data };
}

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

// No external resources are loaded. Every application fetch is intercepted here.
// Only the application's long timeout is controlled; normal DOM lifecycle remains real.
function fixture(t, options = {}) {
  const requests = [];
  const copied = [];
  const errors = [];
  const deadlines = new Map();
  let timerId = 1000000;
  const virtualConsole = new VirtualConsole();
  virtualConsole.on('jsdomError', error => errors.push(error));
  const dom = new JSDOM(html, {
    url: 'https://azovnorth.ca/',
    runScripts: options.scripts === false ? 'outside-only' : 'dangerously',
    virtualConsole,
    beforeParse(window) {
      const nativeSetTimeout = window.setTimeout.bind(window);
      const nativeClearTimeout = window.clearTimeout.bind(window);
      window.setTimeout = (callback, milliseconds, ...args) => {
        if (milliseconds === 20000) {
          const id = ++timerId;
          deadlines.set(id, () => callback(...args));
          return id;
        }
        return nativeSetTimeout(callback, milliseconds, ...args);
      };
      window.clearTimeout = id => {
        if (deadlines.delete(id)) return;
        nativeClearTimeout(id);
      };
      if (options.fetch !== false) {
        window.fetch = (url, init) => {
          assert.equal(url, endpoint, 'only the existing enquiry destination may be used');
          const request = { url, init, entries: Array.from(init.body.entries()) };
          requests.push(request);
          return options.fetch ? options.fetch(request) : Promise.resolve(response({ next: '/thanks' }));
        };
      }
      if (options.clipboard !== false) {
        Object.defineProperty(window.navigator, 'clipboard', {
          configurable: true,
          value: {
            writeText: async text => {
              if (options.clipboardError) throw new Error('Clipboard denied');
              copied.push(text);
            }
          }
        });
      }
    }
  });
  const { window } = dom;
  const document = window.document;
  t.after(() => {
    dom.window.close();
    assert.deepEqual(errors, [], 'page scripts should not throw');
  });
  return {
    window, document, requests, copied,
    form: document.getElementById('enquiry-form'),
    quickForm: document.getElementById('contact-form'),
    status: document.getElementById('enquiry-status'),
    field: id => document.getElementById(id),
    timeout() {
      assert.equal(deadlines.size, 1, 'one pending confirmation timeout');
      const [id, callback] = deadlines.entries().next().value;
      deadlines.delete(id);
      callback();
    }
  };
}

function fill(page, overrides = {}) {
  const fields = {
    'f-contact': 'Test Customer',
    'f-email': 'customer@example.invalid',
    'f-notes': 'Please review the packaging controller during planned maintenance.',
    'f-company': 'Example Company',
    'f-phone': '+1 204 555 0100 ext 12',
    'f-location': 'Winnipeg',
    'f-machine': 'Packaging Line 3',
    ...overrides
  };
  for (const [id, value] of Object.entries(fields)) page.field(id).value = value;
}

function submit(page, form = page.form) {
  form.requestSubmit();
}

async function settle() {
  await new Promise(resolve => setImmediate(resolve));
  await new Promise(resolve => setImmediate(resolve));
}

function assertDraftIntact(page, expectedName = 'Test Customer') {
  assert.equal(page.field('f-contact').value, expectedName);
  assert.equal(page.field('f-email').value, 'customer@example.invalid');
  assert.match(page.field('f-notes').value, /planned maintenance/);
  assert.equal(page.field('svc-backup').checked, true);
  assert.equal(page.form.querySelector('fieldset').disabled, false);
  assert.equal(page.field('svc-backup').disabled, false);
  assert.equal(page.form.getAttribute('aria-busy'), 'false');
  assert.equal(page.form.querySelector('[data-new-enquiry]').hidden, true);
}

test('native form semantics preserve all nine externally selected service choices without JavaScript', t => {
  const page = fixture(t, { scripts: false });
  const choices = Array.from(page.document.querySelectorAll('input[form="enquiry-form"][name="services"]'));
  assert.equal(choices.length, 9);
  assert.equal(page.form.action, endpoint);
  assert.equal(page.form.method, 'post');
  choices.forEach(choice => {
    assert.equal(choice.form, page.form);
    assert.ok(choice.value && choice.value !== 'on');
    choice.checked = true;
  });
  fill(page);
  const data = new page.window.FormData(page.form);
  assert.deepEqual(data.getAll('services'), choices.map(choice => choice.value));
  assert.equal(data.get('name'), 'Test Customer');
  assert.equal(data.get('email'), 'customer@example.invalid');
  assert.match(data.get('message'), /planned maintenance/);
  assert.equal(data.get('_gotcha'), '');
  assert.match(data.get('subject'), /project enquiry/i);
  for (const name of ['name', 'email', 'message']) assert.equal(page.form.elements.namedItem(name).required, true);
  assert.equal(page.form.elements.namedItem('phone').type, 'tel');
  assert.equal(page.form.elements.namedItem('phone').required, false);
  for (const id of ['f-contact', 'f-email', 'f-notes', 'f-company', 'f-phone', 'f-location', 'f-machine']) {
    assert.ok(page.field(id).labels.length, `${id} has an associated label`);
  }
  assert.equal(page.requests.length, 0);
});

test('the native POST path remains available when fetch is unavailable', t => {
  const page = fixture(t, { fetch: false });
  fill(page);
  const event = new page.window.Event('submit', { bubbles: true, cancelable: true });
  assert.equal(page.form.dispatchEvent(event), true);
  assert.equal(event.defaultPrevented, false);
  assert.equal(page.requests.length, 0);
});

test('copy reads current text and current added/removed services even without input events', async t => {
  const page = fixture(t);
  fill(page, { 'f-machine': 'Original machine' });
  page.field('svc-audit').checked = true;
  page.field('copy-summary').click();
  await settle();
  fill(page, { 'f-machine': 'Revised machine', 'f-notes': 'Revised maintenance scope.' });
  page.field('svc-audit').checked = false;
  page.field('svc-backup').checked = true;
  page.field('svc-hmi').checked = true;
  page.field('copy-summary').click();
  await settle();
  assert.equal(page.copied.length, 2);
  const latest = page.copied[1];
  assert.match(latest, /Revised machine/);
  assert.match(latest, /Revised maintenance scope/);
  assert.ok(latest.includes(page.field('svc-backup').value));
  assert.ok(latest.includes(page.field('svc-hmi').value));
  assert.ok(!latest.includes(page.field('svc-audit').value));
  assert.doesNotMatch(latest, /Original machine/);
  assert.equal(page.field('summary').textContent, latest);
  assert.equal(page.requests.length, 0, 'copying must never submit');
});

test('submission captures the latest named fields and service values before locking', async t => {
  const page = fixture(t);
  fill(page, { 'f-machine': 'Old name' });
  page.field('copy-summary').click();
  fill(page, { 'f-machine': 'Latest name' });
  page.field('svc-backup').checked = true;
  page.field('svc-hmi').checked = true;
  submit(page);
  await settle();
  assert.equal(page.requests.length, 1);
  const { init } = page.requests[0];
  assert.equal(init.method, 'POST');
  assert.equal(init.headers.Accept, 'application/json');
  assert.equal(init.headers['Content-Type'], undefined, 'the browser supplies the multipart boundary');
  assert.equal(init.body.get('machine'), 'Latest name');
  assert.equal(init.body.get('phone'), '+1 204 555 0100 ext 12');
  assert.equal(init.body.get('site_location'), 'Winnipeg');
  assert.deepEqual(init.body.getAll('services'), [page.field('svc-backup').value, page.field('svc-hmi').value]);
  assert.match(init.body.get('enquiry_summary'), /Latest name/);
  assert.doesNotMatch(init.body.get('enquiry_summary'), /Old name/);
  assert.equal(page.status.dataset.state, 'success');
});

test('empty, whitespace-only and malformed required values cause no submission', async t => {
  const cases = [
    { 'f-contact': '' },
    { 'f-contact': '   ' },
    { 'f-email': '' },
    { 'f-email': 'not-an-email' },
    { 'f-notes': '' },
    { 'f-notes': ' \n\t ' }
  ];
  for (const invalid of cases) {
    await t.test(JSON.stringify(invalid), async t => {
      const page = fixture(t);
      fill(page, invalid);
      submit(page);
      await settle();
      assert.equal(page.requests.length, 0);
      assert.equal(page.form.checkValidity(), false);
      assert.equal(page.form.querySelector('fieldset').disabled, false);
    });
  }
});

test('a valid enquiry does not require selecting a service or supplying a phone', async t => {
  const page = fixture(t);
  fill(page, { 'f-phone': '', 'f-company': '', 'f-machine': '', 'f-location': '' });
  submit(page);
  await settle();
  assert.equal(page.requests.length, 1);
  assert.deepEqual(page.requests[0].init.body.getAll('services'), []);
  assert.equal(page.status.dataset.state, 'success');
});

test('pending and accepted enquiries cannot be sent repeatedly; accepted details remain available', async t => {
  const pending = deferred();
  const page = fixture(t, { fetch: () => pending.promise });
  fill(page);
  page.field('svc-backup').checked = true;
  page.field('svc-support').disabled = true;
  submit(page);
  submit(page);
  assert.equal(page.requests.length, 1);
  assert.equal(page.form.getAttribute('aria-busy'), 'true');
  assert.equal(page.status.dataset.state, 'pending');
  assert.equal(page.form.querySelector('fieldset').disabled, true);
  assert.equal(page.field('svc-backup').disabled, true);
  assert.deepEqual(page.requests[0].init.body.getAll('services'), [page.field('svc-backup').value]);
  pending.resolve(response({ next: '/thanks' }));
  await settle();
  assert.equal(page.status.dataset.state, 'success');
  assert.equal(page.form.getAttribute('aria-busy'), 'false');
  assert.equal(page.form.querySelector('fieldset').disabled, true);
  assert.equal(page.form.querySelector('[data-new-enquiry]').hidden, false);
  assert.equal(page.field('f-contact').value, 'Test Customer');
  assert.equal(page.field('svc-backup').checked, true);
  submit(page);
  await settle();
  assert.equal(page.requests.length, 1);
});

test('starting another enquiry resets only that form and restores original disabled states', async t => {
  const page = fixture(t);
  fill(page);
  page.field('svc-backup').checked = true;
  page.field('svc-support').disabled = true;
  page.field('contact-name').value = 'Separate contact draft';
  page.field('contact-message').value = 'Keep this other message.';
  submit(page);
  await settle();
  page.form.querySelector('[data-new-enquiry]').click();
  assert.equal(page.field('f-contact').value, '');
  assert.equal(page.field('f-email').value, '');
  assert.equal(page.field('f-notes').value, '');
  assert.equal(page.field('svc-backup').checked, false);
  assert.equal(page.field('svc-backup').disabled, false);
  assert.equal(page.field('svc-support').disabled, true);
  assert.equal(page.form.querySelector('fieldset').disabled, false);
  assert.equal(page.form.querySelector('[data-new-enquiry]').hidden, true);
  assert.equal(page.field('contact-name').value, 'Separate contact draft');
  assert.equal(page.field('contact-message').value, 'Keep this other message.');
  assert.equal(page.document.activeElement, page.field('f-contact'));
  fill(page, { 'f-machine': 'Next machine' });
  submit(page);
  await settle();
  assert.equal(page.requests.length, 2);
  assert.equal(page.requests[1].init.body.get('machine'), 'Next machine');
});

test('explicit legacy JSON success is accepted without requiring a redirect', async t => {
  const page = fixture(t, { fetch: async () => response({ ok: true }) });
  fill(page);
  submit(page);
  await settle();
  assert.equal(page.status.dataset.state, 'success');
  assert.equal(page.window.location.href, 'https://azovnorth.ca/');
});

test('provider validation feedback is accessible, rendered as text, and does not erase the draft', async t => {
  const detail = '<img src=x onerror=alert(1)> Please check your email.';
  const page = fixture(t, { fetch: async () => response({ errors: [{ field: 'email', message: detail }] }, 422) });
  fill(page);
  page.field('svc-backup').checked = true;
  submit(page);
  await settle();
  assert.equal(page.status.dataset.state, 'error');
  assert.ok(page.status.textContent.includes(detail));
  assert.equal(page.status.querySelector('img'), null);
  assert.equal(page.field('f-email').getAttribute('aria-invalid'), 'true');
  assert.ok(page.field('f-email').getAttribute('aria-describedby').split(/\s+/).includes(page.status.id));
  assert.equal(page.status.getAttribute('aria-live'), 'polite');
  assertDraftIntact(page);
  page.field('f-email').dispatchEvent(new page.window.Event('input', { bubbles: true }));
  assert.equal(page.field('f-email').hasAttribute('aria-invalid'), false);
});

test('rate limits, service failures and unconfirmed responses retain the complete draft without retries', async t => {
  const cases = [
    ['rate limit', () => response({ error: 'Too many requests' }, 429), /temporarily limiting/i],
    ['server failure', () => response({ error: 'Unavailable' }, 503), /could not confirm/i],
    ['non-JSON response', () => ({ ok: true, status: 200, json: async () => { throw new SyntaxError('HTML response'); } }), /could not confirm/i],
    ['unexpected JSON', () => response({}), /could not confirm/i],
    ['negative success flag', () => response({ next: '/thanks', ok: false }), /could not confirm/i],
    ['errors despite HTTP success', () => response({ next: '/thanks', errors: [{ message: 'Validation failed' }] }), /Validation failed/],
    ['network rejection', () => Promise.reject(new TypeError('Network unavailable')), /could not confirm/i]
  ];
  for (const [name, result, expected] of cases) {
    await t.test(name, async t => {
      const page = fixture(t, { fetch: async () => result() });
      fill(page);
      page.field('svc-backup').checked = true;
      submit(page);
      await settle();
      assert.equal(page.status.dataset.state, 'error');
      assert.match(page.status.textContent, expected);
      assertDraftIntact(page);
      await settle();
      assert.equal(page.requests.length, 1, 'failures never automatically retry');
    });
  }
});

test('timeout is unconfirmed delivery; a late response cannot overwrite the failure or send again', async t => {
  const pending = deferred();
  const page = fixture(t, { fetch: () => pending.promise });
  fill(page);
  page.field('svc-backup').checked = true;
  submit(page);
  page.timeout();
  await settle();
  assert.equal(page.requests[0].init.signal.aborted, true);
  assert.match(page.status.textContent, /could not confirm/i);
  assert.match(page.status.textContent, /before sending it again/i);
  assertDraftIntact(page);
  const status = page.status.textContent;
  pending.resolve(response({ next: '/thanks' }));
  await settle();
  assert.equal(page.status.textContent, status);
  assert.equal(page.status.dataset.state, 'error');
  assert.equal(page.requests.length, 1);
});

test('the quick contact form uses the same guarded submission and success handling', async t => {
  const pending = deferred();
  const page = fixture(t, { fetch: () => pending.promise });
  page.field('contact-name').value = 'Quick Contact';
  page.field('contact-email').value = 'quick@example.invalid';
  page.field('contact-message').value = 'Please discuss a future controls change.';
  fill(page, { 'f-contact': 'Unrelated draft' });
  submit(page, page.quickForm);
  submit(page, page.quickForm);
  assert.equal(page.requests.length, 1);
  assert.equal(page.requests[0].init.body.get('name'), 'Quick Contact');
  assert.equal(page.requests[0].init.body.get('email'), 'quick@example.invalid');
  assert.equal(page.requests[0].init.body.has('enquiry_summary'), false);
  assert.equal(page.quickForm.querySelector('fieldset').disabled, true);
  pending.resolve(response({ next: '/thanks' }));
  await settle();
  assert.equal(page.field('contact-status').dataset.state, 'success');
  page.quickForm.querySelector('[data-new-enquiry]').click();
  assert.equal(page.field('contact-name').value, '');
  assert.equal(page.field('f-contact').value, 'Unrelated draft');
});

test('clipboard refusal and absence leave a selectable current preview without changing send feedback', async t => {
  for (const options of [{ clipboard: false }, { clipboardError: true }]) {
    await t.test(JSON.stringify(options), async t => {
      const page = fixture(t, options);
      fill(page);
      page.status.textContent = 'Keep this delivery information.';
      page.field('copy-summary').click();
      await settle();
      assert.match(page.field('copy-status').textContent, /copy it manually/i);
      assert.match(page.field('summary').textContent, /Packaging Line 3/);
      assert.equal(page.field('summary').tabIndex, 0);
      assert.equal(page.status.textContent, 'Keep this delivery information.');
      assert.equal(page.requests.length, 0);
    });
  }
});

test('page lifecycle events refresh the preview without discarding restored draft values', async t => {
  const page = fixture(t);
  fill(page);
  page.field('svc-backup').checked = true;
  page.document.dispatchEvent(new page.window.Event('DOMContentLoaded'));
  page.window.dispatchEvent(new page.window.Event('pageshow'));
  await settle();
  assert.equal(page.field('f-contact').value, 'Test Customer');
  assert.equal(page.field('svc-backup').checked, true);
  assert.match(page.field('summary').textContent, /Packaging Line 3/);
  assert.equal(page.requests.length, 0);
});
