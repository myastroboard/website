/* =========================================================
   MyAstroDisplay installer page - step 3: the MyAstroBoard address, sent to the screen over USB
   with Web Serial and the screen's MAD1 line protocol (myastroboard/myastrodisplay,
   docs/setup-protocol.md). Steps 1 and 2 (flash, Wi-Fi) are ESP Web Tools' install dialog.

   Every line the screen sends that does not start with "MAD1 " is its log: ignored here.
   ========================================================= */
(function () {
  'use strict';

  var PREFIX = 'MAD1 ';
  var BAUD_RATE = 115200;
  // The screen may restart when the port opens: STATUS is retried for about 20 s.
  var STATUS_WAIT_MS = 2000;
  var STATUS_ATTEMPTS = 10;
  var LANG_WAIT_MS = 2000;
  var LANG_ATTEMPTS = 3;
  // SERVER makes the screen call the server: up to 15 s per attempt.
  var SERVER_WAIT_MS = 15000;
  var SERVER_ATTEMPTS = 2;

  var form = document.getElementById('server-form');
  var input = document.getElementById('server-address');
  var sendButton = document.getElementById('server-send');
  var statusLine = document.getElementById('server-status');
  var unsupported = document.getElementById('installer-unsupported');
  if (!form || !input || !sendButton || !statusLine) return;

  // --- Texts, from the site's translations (display.*) ---

  function resolve(obj, key) {
    return key.split('.').reduce(function (o, k) { return o && o[k]; }, obj);
  }

  function text(key, params) {
    var all = window.MAB_TRANSLATIONS || {};
    var lang = document.documentElement.lang || 'en';
    var value = resolve(all[lang], 'display.' + key);
    if (typeof value !== 'string') value = resolve(all.en, 'display.' + key);
    if (typeof value !== 'string') return key;
    return value.replace(/\{(\w+)\}/g, function (match, name) {
      return params && params[name] !== undefined ? String(params[name]) : match;
    });
  }

  function showStatus(kind, message) {
    statusLine.hidden = false;
    statusLine.textContent = message;
    statusLine.classList.remove('is-busy', 'is-ok', 'is-error');
    statusLine.classList.add('is-' + kind);
  }

  // --- A serial session: send a command, wait for its MAD1 answer ---

  function Session(port) {
    this.port = port;
    this.pending = null;  // { match, resolve }
    this.buffer = '';
    this.reader = null;
    this.writer = null;
    this.piped = null;
  }

  Session.prototype.open = async function () {
    await this.port.open({ baudRate: BAUD_RATE });
    var decoder = new TextDecoderStream();
    this.piped = this.port.readable.pipeTo(decoder.writable).catch(function () {});
    this.reader = decoder.readable.getReader();
    this.writer = this.port.writable.getWriter();
    this.readLoop();
  };

  Session.prototype.readLoop = async function () {
    try {
      for (;;) {
        var chunk = await this.reader.read();
        if (chunk.done) return;
        this.buffer += chunk.value;
        var lines = this.buffer.split('\n');
        this.buffer = lines.pop();
        for (var i = 0; i < lines.length; i++) this.onLine(lines[i].replace(/\r$/, ''));
      }
    } catch (e) {
      // The port closed or the screen was unplugged: a pending command times out.
    }
  };

  Session.prototype.onLine = function (line) {
    var at = line.indexOf(PREFIX);
    if (at === -1 || !this.pending) return;
    var answer = line.slice(at + PREFIX.length).trim();
    if (this.pending.match.test(answer)) {
      var done = this.pending.resolve;
      this.pending = null;
      done(answer);
    }
  };

  // Sends "MAD1 <command>" until an answer matching `match` arrives; null after the last attempt.
  Session.prototype.ask = async function (command, match, waitMs, attempts) {
    var self = this;
    var bytes = new TextEncoder().encode(PREFIX + command + '\n');
    for (var attempt = 0; attempt < attempts; attempt++) {
      var answer = await new Promise(function (resolve) {
        var timer = setTimeout(function () {
          self.pending = null;
          resolve(null);
        }, waitMs);
        self.pending = {
          match: match,
          resolve: function (value) {
            clearTimeout(timer);
            resolve(value);
          }
        };
        self.writer.write(bytes).catch(function () {});
      });
      if (answer !== null) return answer;
    }
    return null;
  };

  Session.prototype.close = async function () {
    try {
      if (this.reader) await this.reader.cancel();
      if (this.piped) await this.piped;
      if (this.writer) this.writer.releaseLock();
      await this.port.close();
    } catch (e) {
      // Already closed (unplugged): nothing left to release.
    }
  };

  // --- What an answer means for the user ---

  function serverErrorMessage(answer) {
    // "ERROR SERVER <code>[ <English reason>]"
    var rest = answer.slice('ERROR SERVER '.length);
    var space = rest.indexOf(' ');
    var code = space === -1 ? rest : rest.slice(0, space);
    var reason = space === -1 ? '' : rest.slice(space + 1);
    var known = ['invalid_url', 'no_wifi', 'unreachable', 'disabled', 'not_myastroboard', 'api_unsupported'];
    if (known.indexOf(code) !== -1) return text('error_' + code, { reason: reason });
    return text('error_http', { code: code });
  }

  function languageTag() {
    var lang = document.documentElement.lang || 'en';
    return /^[a-z]{2,3}(-[A-Za-z0-9]{1,8})*$/.test(lang) ? lang : 'en';
  }

  // The port the install dialog was given stays allowed for this page: reuse it rather than
  // asking again. Only a choice among several, or none, opens the browser's port list.
  async function choosePort() {
    var allowed = await navigator.serial.getPorts();
    if (allowed.length === 1) return allowed[0];
    return navigator.serial.requestPort();
  }

  async function sendAddress(address) {
    var port;
    try {
      port = await choosePort();
    } catch (e) {
      showStatus('error', text('error_no_port'));
      return;
    }
    var session = new Session(port);
    try {
      try {
        await session.open();
      } catch (e) {
        showStatus('error', text('error_port_busy'));
        return;
      }

      showStatus('busy', text('status_talking'));
      var status = await session.ask('STATUS', /^STATUS /, STATUS_WAIT_MS, STATUS_ATTEMPTS);
      if (status === null) {
        showStatus('error', text('error_no_answer'));
        return;
      }
      if (status.indexOf('wifi=connected') === -1) {
        showStatus('error', text('error_no_wifi'));
        return;
      }

      // The page's language first: the pairing texts the server sends then come in it.
      await session.ask('LANG ' + languageTag(), /^(OK|ERROR) LANG\b/, LANG_WAIT_MS, LANG_ATTEMPTS);

      showStatus('busy', text('status_checking'));
      var answer = await session.ask('SERVER ' + address, /^(OK|ERROR) SERVER\b/, SERVER_WAIT_MS, SERVER_ATTEMPTS);
      if (answer === null) {
        showStatus('error', text('error_no_answer'));
      } else if (answer.indexOf('OK SERVER ') === 0) {
        // "OK SERVER <normalized address> <MyAstroBoard version>"
        var parts = answer.split(' ');
        showStatus('ok', text('status_ok', { address: parts[2] || address, version: parts[3] || '' }));
      } else {
        showStatus('error', serverErrorMessage(answer));
      }
    } finally {
      await session.close();
    }
  }

  // --- Wiring ---

  if (!('serial' in navigator)) {
    if (unsupported) unsupported.hidden = false;
    sendButton.disabled = true;
    input.disabled = true;
    return;
  }

  // ESP Web Tools adds its install dialog to the page body and removes it once closed: the Wi-Fi
  // is then done, or skipped, and the address comes next.
  var addressStep = input.closest('.step-item');
  new MutationObserver(function (changes) {
    changes.forEach(function (change) {
      change.addedNodes.forEach(function (node) {
        if (node.nodeName !== 'EWT-INSTALL-DIALOG') return;
        node.addEventListener('closed', function () {
          if (addressStep) addressStep.scrollIntoView({ behavior: 'smooth', block: 'center' });
          input.focus({ preventScroll: true });
        }, { once: true });
      });
    });
  }).observe(document.body, { childList: true });

  form.addEventListener('submit', function (event) {
    event.preventDefault();
    var address = input.value.trim();
    if (!address) {
      showStatus('error', text('error_empty'));
      input.focus();
      return;
    }
    if (/\s/.test(address)) {
      showStatus('error', text('error_invalid_url', { reason: '' }));
      input.focus();
      return;
    }
    sendButton.disabled = true;
    sendAddress(address).finally(function () {
      sendButton.disabled = false;
    });
  });
})();
