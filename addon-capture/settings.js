/* global browser */
// Shared setting validation for the options page and the popup.

const DEFAULTS = { galleryUrl: 'http://127.0.0.1:8765', token: '', autoRegister: true };

function parseSettings(galleryUrl, token) {
  const url = String(galleryUrl ?? '').trim().replace(/\/+$/, '');
  if (!/^https?:\/\/[^/\s]+$/i.test(url)) {
    throw new Error('Адресът трябва да е http:// или https:// без път, например http://127.0.0.1:8765');
  }
  const secret = String(token ?? '').trim();
  if (secret.length < 32) throw new Error('Token-ът трябва да е поне 32 знака.');
  return { galleryUrl: url, token: secret };
}

if (typeof module !== 'undefined') module.exports = { DEFAULTS, parseSettings };
