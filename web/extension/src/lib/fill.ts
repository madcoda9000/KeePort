/** What filling did on the page. */
export type FillResult =
  | 'filled'
  | 'username-only'
  | 'password-only'
  | 'totp'
  | 'no-form'
  | 'embedded-frame';

/**
 * Fills a login form in the top frame of the page. It is injected with scripting.executeScript only when the user
 * clicks "Fill", so it must not use anything from outside its own body. It never submits the form.
 * @param username - The username, or null to leave the username field alone.
 * @param password - The password, or null for a TOTP code only.
 * @param totp - A TOTP code to fill instead of username and password, or null.
 */
export function fillLoginForm(username: string | null, password: string | null, totp: string | null): FillResult {
  /**
   * Whether a field can be seen and typed into.
   * @param input - The field.
   */
  const usable = (input: HTMLInputElement) => {
    if (input.disabled || input.readOnly) return false;
    const style = window.getComputedStyle(input);
    if (style.visibility === 'hidden' || style.display === 'none' || Number(style.opacity) === 0) return false;
    const rect = input.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  };
  /**
   * Sets a value like typing does, so React, Vue and Angular forms notice it.
   * @param input - The field.
   * @param value - The value.
   */
  const setValue = (input: HTMLInputElement, value: string) => {
    input.focus();
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    if (setter) setter.call(input, value);
    else input.value = value;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  };
  const inputs = Array.from(document.querySelectorAll('input')).filter(usable);
  /**
   * Whether a field looks like a username or e-mail field.
   * @param input - The field.
   */
  const looksLikeUser = (input: HTMLInputElement) => {
    const type = (input.type || 'text').toLowerCase();
    if (!['text', 'email', 'tel', ''].includes(type)) return false;
    const auto = (input.autocomplete || '').toLowerCase();
    if (auto.includes('username') || auto.includes('email')) return true;
    if (type === 'email') return true;
    const hint = `${input.name} ${input.id} ${input.placeholder} ${input.getAttribute('aria-label') ?? ''}`.toLowerCase();
    return /user|login|e-?mail|account|benutzer|identifiant|nutzer/.test(hint);
  };

  if (totp !== null) {
    const target = inputs.find(/** A one-time code field. @param i - One field. */ (i) => (i.autocomplete || '').toLowerCase() === 'one-time-code')
      ?? (document.activeElement instanceof HTMLInputElement && usable(document.activeElement) ? document.activeElement : null);
    if (!target) return 'no-form';
    setValue(target, totp);
    return 'totp';
  }

  const passwordField = inputs.find(/** A password field. @param i - One field. */ (i) => i.type === 'password');
  if (passwordField) {
    const form = passwordField.form;
    const before = inputs.filter(/** Text fields before the password field, preferably in its form. @param i - One field. */ (i) =>
      i !== passwordField && (!form || i.form === form) && (passwordField.compareDocumentPosition(i) & Node.DOCUMENT_POSITION_PRECEDING) !== 0);
    const userField = [...before].reverse().find(looksLikeUser)
      ?? [...before].reverse().find(/** Any text field right before. @param i - One field. */ (i) => ['text', 'email', 'tel'].includes((i.type || 'text').toLowerCase()));
    if (userField && username !== null) setValue(userField, username);
    if (password !== null) setValue(passwordField, password);
    return userField && username !== null ? 'filled' : 'password-only';
  }

  const userOnly = inputs.find(looksLikeUser);
  if (userOnly && username !== null) {
    setValue(userOnly, username);
    return 'username-only';
  }
  const frames = Array.from(document.querySelectorAll('iframe')).filter(/** A visible frame. @param f - One frame. */ (f) => {
    const rect = f.getBoundingClientRect();
    return rect.width > 100 && rect.height > 60;
  });
  return frames.length > 0 ? 'embedded-frame' : 'no-form';
}

/** What was typed into the login form of the page. */
export interface PageLogin {
  username: string;
  password: string;
  /** A new password from a sign-up or change-password form, if there is one. */
  newPassword: string;
}

/**
 * Reads what the user typed into the login or sign-up form of the top frame, for "Take from this page". Injected with
 * scripting.executeScript only when the user clicks it, so it must not use anything from outside its own body.
 */
export function readLoginForm(): PageLogin {
  /**
   * Whether a field can be seen.
   * @param input - The field.
   */
  const visible = (input: HTMLInputElement) => {
    const style = window.getComputedStyle(input);
    const rect = input.getBoundingClientRect();
    return style.visibility !== 'hidden' && style.display !== 'none' && rect.width > 0 && rect.height > 0;
  };
  const inputs = Array.from(document.querySelectorAll('input')).filter(visible);
  const passwords = inputs.filter(/** Password fields. @param i - One field. */ (i) => i.type === 'password' && i.value);
  const newPassword = passwords.find(/** A new-password field. @param i - One field. */ (i) => (i.autocomplete || '').toLowerCase().includes('new-password'))?.value
    ?? (passwords.length >= 2 ? passwords[passwords.length - 1].value : '');
  const current = passwords.find(/** A current-password field. @param i - One field. */ (i) => !(i.autocomplete || '').toLowerCase().includes('new-password'));
  /**
   * Whether a field looks like a username or e-mail field.
   * @param input - The field.
   */
  const looksLikeUser = (input: HTMLInputElement) => {
    const type = (input.type || 'text').toLowerCase();
    if (!['text', 'email', 'tel', ''].includes(type) || !input.value) return false;
    const auto = (input.autocomplete || '').toLowerCase();
    if (auto.includes('username') || auto.includes('email') || type === 'email') return true;
    const hint = `${input.name} ${input.id} ${input.placeholder} ${input.getAttribute('aria-label') ?? ''}`.toLowerCase();
    return /user|login|e-?mail|account|benutzer|identifiant|nutzer/.test(hint);
  };
  const anchor = current ?? passwords[0];
  const before = anchor
    ? inputs.filter(/** Fields before the password field. @param i - One field. */ (i) => (anchor.compareDocumentPosition(i) & Node.DOCUMENT_POSITION_PRECEDING) !== 0)
    : inputs;
  const user = [...before].reverse().find(looksLikeUser) ?? inputs.find(looksLikeUser);
  return { username: user?.value ?? '', password: current?.value ?? passwords[0]?.value ?? '', newPassword };
}
