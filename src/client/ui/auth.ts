// The front door: New player or Returning player, and behind each its form: sign in, or make an account (a username
// and password) and then, in the creation panel, a character: a name and the suit's fourteen colours
// (ui/suit-colours.ts), beside the live person in them. Each field's length is its placeholder; a broken rule shows
// under the form. The submit button then stays disabled until the session hands over.
import { PASSWORD, USERNAME, validUsername } from "../../shared/auth";
import { CAPTAIN_NAME, captainName, captainNameFault, type CaptainNameFault } from "../../shared/captain-name";
import { createSuitPicker } from "./suit-colours";
import type { CreationPreview } from "../view/menu";
import { cssZoom } from "../hud/dom";
import { sessionName } from "../net/connection";
import { copyTable, registerWords, say, template } from "../../shared/copy";
import { playChoices } from "./play";

const ERRORS = registerWords("auth errors", "chat", {
  INVALID_CREDENTIALS: "That didn't match.",
  USERNAME_REQUIRED: "Enter your username.",
  PASSWORD_REQUIRED: "Enter your password.",
  NAME_TAKEN: "That name is taken.",
  USERNAME_UNAVAILABLE: "Username unavailable.",
  INVALID_NAME: `Name: ${CAPTAIN_NAME.min}–${CAPTAIN_NAME.max} letters, one word.`,
  INVALID_USERNAME: `Username: ${USERNAME.min}–${USERNAME.max} letters, numbers or underscores.`,
  INVALID_PASSWORD: `Password: ${PASSWORD.min}–${PASSWORD.max} characters.`,
  PASSWORD_MISMATCH: "Passwords don't match.",
  INVALID_COLOURS: "Choose a colour for each suit part.",
  INVALID_INPUT: `Check your username. Password: ${PASSWORD.min}–${PASSWORD.max} characters.`,
  TRY_LATER: "Account request temporarily unavailable.",
} as Record<string, string>, Object.values);

/** Each way a captain name can fail, stated as the rule it breaks. */
const NAME_FAULTS = registerWords("captain name faults", "chat", {
  EMPTY: "Enter a name.",
  SPACES: "One word, no spaces.",
  CHARACTERS: "Letters only, no numbers or symbols.",
  TOO_SHORT: `At least ${CAPTAIN_NAME.min} letters.`,
  TOO_LONG: `At most ${CAPTAIN_NAME.max} letters.`,
  BLOCKED: "That name isn't allowed.",
} as Record<CaptainNameFault, string>, Object.values);

/** What the form says when a request fails without a reason of its own. */
export const AUTH_FAILURES = copyTable("auth failures", "chat", {
  AVAILABILITY: "Couldn't check username availability.",
  SIGN_IN: "Couldn't sign in.",
  CREATE: "Couldn't create your captain.",
  DEV_SIGN_IN: "Dev sign-in failed.",
  UNREACHABLE: "Couldn't reach the server.",
});

const AUTH_CONTROLS = copyTable("auth controls", "control", {
  NEW_PLAYER: "New player",
  RETURNING_PLAYER: "Returning player",
  CONTINUE: "Continue",
  SIGN_IN: "Sign in",
  NAME_HINT: template((min: number, max: number) => `Name here, ${min}–${max} letters`, [2, 12]),
  MIN_LENGTH: template((min: number) => `${min}+ characters`, [8]),
});

interface AuthHost {
  prefetchOnline?(shard: string | null): void;
  /** The creation preview, once the person's rig has loaded. */
  preview: Promise<CreationPreview>;
  /** Credentials accepted (and the session cookie set): connect and enter. */
  signedIn(accountId: string): void;
  /** Stop entry immediately, then revoke the saved session; a failure leaves account switching available to retry. */
  useAnotherAccount(): Promise<string | null>;
}

interface Auth {
  /** Show sign-in after a lost session, or only the reload action: for an incompatible build, or under `message` for a place that would not load. */
  show(message?: string, reloadRequired?: boolean): void;
  /** The session took over: the front door goes. */
  hide(): void;
  /** Entering failed before a session (the socket could not open). */
  failed(message: string): void;
  /** Signs straight in as a staged dev character. Returns whether game entry started. */
  devLogin(name: string): Promise<boolean>;
  /** Prefetch and enter the saved session `probe` (probeSession) found. False means the front door needs input instead of game entry. */
  resume(probe: Promise<unknown>, prefetch: (shard: string | null) => void): Promise<boolean>;
  /** A saved session is being restored (or entered from one): account switching is offered. */
  readonly restoring: boolean;
  /** Use another account: cancel the restored entry and revoke it, leaving the front door or a retryable error. */
  switchAccount(): Promise<void>;
}

/** The saved session's `/api/session` body (sessionName reads it), asked as the page starts; rejects when the server can't answer. */
export async function probeSession(): Promise<unknown> {
  const response = await fetch("/api/session");
  if (!response.ok) throw new Error("Session probe unavailable");
  return response.json();
}

const $ = <T extends HTMLElement>(root: ParentNode, selector: string) => root.querySelector<T>(selector)!;

export function createAuth(root: HTMLElement, host: AuthHost): Auth {
  const credentials = $(root, "#credentials"), creation = $(root, "#creation");
  const modes = $(root, "#play-modes");
  let creatingLocal = false;
  const prefetch = host.prefetchOnline;
  const play = prefetch ? playChoices(root, () => { creatingLocal = true; openCreation(); }, enter,
    () => { void auth.resume(probeSession(), prefetch); }) : null;
  const modesBack = $(root, "#modes-back");
  modesBack.hidden = !play;
  modesBack.onclick = () => showView("modes");
  const choice = $(root, "#auth-choice"), form = $<HTMLFormElement>(root, "#auth-form"), error = $(root, "#auth-error");
  const back = $<HTMLButtonElement>(root, "#auth-back");
  const submit = $<HTMLButtonElement>(root, "#auth-submit"), begin = $<HTMLButtonElement>(root, "#creation-begin");
  const creationForm = $<HTMLFormElement>(root, "#creation-form"), creationError = $(root, "#creation-error");
  const nameInput = $<HTMLInputElement>(root, "#name"), usernameInput = $<HTMLInputElement>(root, "#username");
  const passwordInput = $<HTMLInputElement>(root, "#password"), confirmInput = $<HTMLInputElement>(root, "#confirm");
  const restorationCard = $(root, "#auth-restoration"), restorationStatus = $(root, "#restoration-status");
  const restorationError = $(root, "#restoration-error"), anotherAccount = $<HTMLButtonElement>(root, "#auth-another-account");
  const updateCard = $(root, "#auth-update"), reload = $<HTMLButtonElement>(root, "#auth-reload");
  let reloadRequired = false;
  reload.onclick = () => location.reload();
  let restoration: AbortController | null = null;
  let switchingAccount = false;
  nameInput.placeholder = say(AUTH_CONTROLS, "NAME_HINT", CAPTAIN_NAME.min, CAPTAIN_NAME.max);
  let registering = false;
  let entering = false;
  let usernameTimer = 0;
  let usernameCheck: { username: string; controller: AbortController; promise: Promise<boolean> } | null = null;
  let usernameError = false;
  /** The last sign-in was refused: New player then starts from the name tried. */
  let failedSignIn = false;
  const suit = createSuitPicker(root);
  let preview: CreationPreview | null = null;
  void host.preview.then((ready) => {
    preview = ready;
    suit.attach(ready);
    placePreview();
    if (!creation.hidden) ready.show(true);
  });

  // ---- sign in or create ----
  /** What the credentials card holds: the two doors, the form behind one of them, or a saved session coming back. */
  function showView(view: "modes" | "choice" | "form" | "restoration", message = "") {
    modes.hidden = view !== "modes";
    if (!modes.hidden) play!.show(message);
    choice.hidden = view !== "choice";
    form.hidden = view !== "form";
    restorationCard.hidden = view !== "restoration";
  }
  function setMode(register: boolean) {
    cancelUsernameCheck();
    registering = register;
    // Length hints belong to the new account's form only; signing in needs no reminder.
    usernameInput.placeholder = register ? say(AUTH_CONTROLS, "MIN_LENGTH", USERNAME.min) : "";
    passwordInput.placeholder = register ? say(AUTH_CONTROLS, "MIN_LENGTH", PASSWORD.min) : "";
    $(root, "#auth-caption").textContent = register ? AUTH_CONTROLS.NEW_PLAYER : AUTH_CONTROLS.RETURNING_PLAYER;
    $(root, "#confirm-label").hidden = !register;
    confirmInput.disabled = !register;
    passwordInput.autocomplete = register ? "new-password" : "current-password";
    showEntering();
    showError("");
    if (register && validUsername(usernameInput.value)) void checkUsername();
  }
  $(root, "#auth-new").onclick = () => {
    // After a failed sign-in, the new account keeps the name just tried and asks for a fresh password.
    const retry = failedSignIn;
    showView("form");
    setMode(true);
    if (retry) {
      passwordInput.value = confirmInput.value = "";
      passwordInput.focus();
    } else usernameInput.focus();
  };
  $(root, "#auth-returning").onclick = () => {
    showView("form");
    setMode(false);
    usernameInput.focus();
  };
  // Back to the two doors. What was typed stays, and so does a refused sign-in, for New player to start from.
  back.onclick = () => {
    cancelUsernameCheck();
    showView("choice");
  };
  form.addEventListener("keydown", (event) => {
    if (event.key === "Escape") back.click();
  });

  /** The one error line under the credentials form; `field` is marked invalid and takes focus. */
  function showError(text: string, field?: HTMLInputElement) {
    usernameError = false;
    failedSignIn = false;
    error.textContent = text;
    for (const input of [usernameInput, passwordInput, confirmInput]) input.setAttribute("aria-invalid", String(input === field));
    field?.focus();
  }
  /** A failed sign-in: the message, and New player then makes an account by the name tried. */
  function failSignIn() {
    showError(ERRORS.INVALID_CREDENTIALS!);
    failedSignIn = true;
  }
  /** The creation card's error line; `invalidName` marks the name field, which takes focus. */
  function showCreationError(text: string, invalidName = false) {
    creationError.textContent = text;
    nameInput.setAttribute("aria-invalid", String(invalidName));
    if (invalidName) nameInput.focus();
  }
  /** The first rule the credentials break, checked before any request; null when they can go. */
  function invalidField(): [code: string, field: HTMLInputElement] | null {
    // Sign-in checks the account, never the registration rule (older usernames may be longer).
    if (!usernameInput.value) return ["USERNAME_REQUIRED", usernameInput];
    if (registering) {
      if (!validUsername(usernameInput.value)) return ["INVALID_USERNAME", usernameInput];
      if (!passwordInput.value) return ["INVALID_PASSWORD", passwordInput];
      const length = [...passwordInput.value].length;
      if (length < PASSWORD.min || length > PASSWORD.max) return ["INVALID_PASSWORD", passwordInput];
      if (confirmInput.value !== passwordInput.value) return ["PASSWORD_MISMATCH", confirmInput];
    }
    if (!passwordInput.value) return ["PASSWORD_REQUIRED", passwordInput];
    return null;
  }

  /** Check on entry and blur, before the captain step; obsolete replies must never mark a newer username. */
  function cancelUsernameCheck() {
    clearTimeout(usernameTimer);
    usernameCheck?.controller.abort();
    usernameCheck = null;
  }
  async function checkUsername(): Promise<boolean> {
    clearTimeout(usernameTimer);
    const username = usernameInput.value;
    if (!registering || form.hidden || credentials.hidden || !validUsername(username)) return false;
    if (usernameCheck?.username === username) return usernameCheck.promise;
    cancelUsernameCheck();
    const controller = new AbortController();
    const current = () => usernameCheck?.controller === controller && registering && !form.hidden && !credentials.hidden && usernameInput.value === username && !root.hidden;
    const report = (failure: string | null) => {
      if (failure) {
        showError(ERRORS[failure] ?? AUTH_FAILURES.AVAILABILITY);
        usernameInput.setAttribute("aria-invalid", String(failure === "USERNAME_UNAVAILABLE" || failure === "INVALID_USERNAME"));
        usernameError = true;
      } else if (usernameError) showError("");
    };
    const promise = (async () => {
      try {
        const response = await fetch("/api/username-availability", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ username }), signal: controller.signal,
        });
        const body = await response.json() as { available?: boolean; error?: string };
        if (!current()) return false;
        if (!response.ok || typeof body.available !== "boolean") {
          report(body.error ?? "UNAVAILABLE");
          return false;
        }
        report(body.available ? null : "USERNAME_UNAVAILABLE");
        return body.available;
      } catch {
        if (current()) report("UNAVAILABLE");
        return false;
      } finally {
        if (usernameCheck?.controller === controller) usernameCheck = null;
      }
    })();
    usernameCheck = { username, controller, promise };
    return promise;
  }
  usernameInput.addEventListener("input", () => {
    cancelUsernameCheck();
    if (usernameError) showError("");
    if (registering && validUsername(usernameInput.value))
      usernameTimer = window.setTimeout(() => { void checkUsername(); }, 300);
  });
  usernameInput.addEventListener("blur", () => { void checkUsername(); });

  /** A stable label, disabled until the session takes over. */
  function showEntering() {
    for (const button of [submit, begin]) button.disabled = entering;
    submit.textContent = registering ? AUTH_CONTROLS.CONTINUE : AUTH_CONTROLS.SIGN_IN;
  }
  function enter(accountId: string) {
    if (reloadRequired) return;
    entering = true;
    showEntering();
    host.signedIn(accountId);
  }

  function closeRestoration() {
    restoration?.abort();
    restoration = null;
  }
  async function switchAccount() {
    if (!restoration || switchingAccount) return;
    restoration.abort();
    restoration = null;
    switchingAccount = true;
    anotherAccount.disabled = true;
    restorationError.textContent = "";
    const failure = await host.useAnotherAccount();
    if (reloadRequired) return;
    switchingAccount = false;
    anotherAccount.disabled = false;
    if (failure) {
      // Entry is already cancelled, but a live cookie must be revoked before another login can replace it.
      restoration = new AbortController();
      restorationError.textContent = failure;
      return;
    }
    usernameInput.value = "";
    passwordInput.value = confirmInput.value = "";
    closeRestoration();
    entering = false;
    closeCreation();
    setMode(false);
    showView("choice");
  }
  anotherAccount.onclick = () => void switchAccount();

  // ---- creation: name and colours ----

  /**
   * The column fits the window whole: where the window is too short for it at the interface scale, the whole front door
   * zooms down (--door-fit, style.css) until its foot is on screen, as a game's would.
   */
  function fitDoor() {
    if (root.hidden) return;
    root.style.removeProperty("--door-fit");
    // Its paddings follow the window's height in its own px, so a second pass settles what the first one moved.
    for (let pass = 0; pass < 3 && root.scrollHeight > root.clientHeight + 0.5; pass++) {
      const fit = (parseFloat(root.style.getPropertyValue("--door-fit")) || 1) * root.clientHeight / root.scrollHeight;
      root.style.setProperty("--door-fit", String(+fit.toFixed(4)));
    }
  }
  /**
   * Creation's person stands to the right of both the wordmark and the panel. Their layout boxes stay stable during
   * the card's opening animation; the preview takes window pixels, so apply the page's interface zoom.
   */
  const mark = $(root, ".auth-mark");
  function placePreview() {
    if (creation.hidden || !preview) return;
    const titleRight = mark.offsetLeft + mark.offsetWidth, cardRight = creation.offsetLeft + creation.offsetWidth;
    const zoom = cssZoom(mark), margin = 24 * zoom;
    preview.place({ left: Math.max(titleRight, cardRight) * zoom + margin, top: margin, right: innerWidth - margin, bottom: innerHeight - margin });
  }
  const layoutDoor = () => { fitDoor(); placePreview(); };
  const door = new ResizeObserver(layoutDoor);
  for (const element of [root, credentials, creation, updateCard]) door.observe(element);
  addEventListener("resize", layoutDoor);

  function closeCreation() {
    creation.hidden = true;
    credentials.hidden = reloadRequired;
    begin.disabled = false;
    preview?.show(false);
  }
  /** Opens the creation panel beside the live person, the account's credentials checked and held. */
  function openCreation() {
    if (reloadRequired) return;
    credentials.hidden = true;
    creation.hidden = false;
    showCreationError("");
    placePreview();
    preview?.show(true);
    nameInput.focus();
  }
  $(root, "#creation-back").onclick = () => {
    if (begin.disabled) return;
    closeCreation();
    if (creatingLocal) {
      creatingLocal = false;
      showView("modes");
      return;
    }
    usernameInput.focus();
  };
  creation.addEventListener("keydown", (event) => {
    if (event.key === "Escape") $(root, "#creation-back").click();
  });
  // A drag on the sky around the cards turns the person; a click on the person picks the slot of the part under it.
  root.addEventListener("pointerdown", (event) => {
    if (creation.hidden || event.target !== root || event.button !== 0) return;
    let x = event.clientX, travel = 0;
    root.setPointerCapture(event.pointerId);
    const move = (next: PointerEvent) => {
      preview?.turn((next.clientX - x) * 0.012);
      travel += Math.abs(next.clientX - x);
      x = next.clientX;
    };
    root.addEventListener("pointermove", move);
    root.addEventListener("pointerup", (up) => {
      root.removeEventListener("pointermove", move);
      if (travel < 4) void suit.pickAt(up.clientX, up.clientY);
    }, { once: true });
  });

  async function post(path: string, body: unknown): Promise<{ accountId: string } | { error: string }> {
    const response = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const result: unknown = await response.json().catch(() => null);
    if (response.ok && result && typeof result === "object" && "accountId" in result &&
      typeof result.accountId === "string" && result.accountId.length > 0) return { accountId: result.accountId };
    return { error: result && typeof result === "object" && "error" in result && typeof result.error === "string" ? result.error : "UNAVAILABLE" };
  }

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (form.hidden || entering || submit.disabled) return;
    const invalid = invalidField();
    if (invalid) return showError(ERRORS[invalid[0]]!, invalid[1]);
    if (registering) {
      const username = usernameInput.value;
      submit.disabled = true;
      try {
        if (!await checkUsername() || !registering || usernameInput.value !== username || root.hidden) return;
        const invalid = invalidField();
        if (invalid) return showError(ERRORS[invalid[0]]!, invalid[1]);
        showError("");
        openCreation();
      } finally { submit.disabled = entering; }
      return;
    }
    showError("");
    submit.disabled = true;
    try {
      const result = await post("/api/login", { username: usernameInput.value, password: passwordInput.value });
      if ("error" in result) {
        if (result.error === "INVALID_CREDENTIALS" || result.error === "INVALID_INPUT") return failSignIn();
        return showError(ERRORS[result.error] ?? AUTH_FAILURES.SIGN_IN);
      }
      passwordInput.value = "";
      enter(result.accountId);
    } catch {
      showError(AUTH_FAILURES.SIGN_IN);
    } finally {
      submit.disabled = entering;
    }
  });
  // Begin: the account and its character in one request. A refused name stays on the card; anything else returns to
  // the credentials.
  creationForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (entering || begin.disabled) return;
    const fault = captainNameFault(nameInput.value);
    if (fault !== null) return showCreationError(NAME_FAULTS[fault], true);
    const name = captainName(nameInput.value)!;
    showCreationError("");
    begin.disabled = true;
    try {
      if (creatingLocal) {
        creatingLocal = false;
        closeCreation();
        showView("modes");
        await play!.launch({ kind: "new", name, colours: suit.colours() });
        return;
      }
      const result = await post("/api/register", {
        username: usernameInput.value, password: passwordInput.value, name, colours: suit.colours(),
      });
      if ("error" in result) {
        const failure = result.error;
        if (failure === "NAME_TAKEN" || failure === "INVALID_NAME") return showCreationError(ERRORS[failure]!, true);
        if (failure === "INVALID_COLOURS" || failure === "TRY_LATER") return showCreationError(ERRORS[failure]!);
        closeCreation();
        showError(ERRORS[failure] ?? AUTH_FAILURES.CREATE, failure === "USERNAME_UNAVAILABLE" ? usernameInput : undefined);
        return;
      }
      passwordInput.value = confirmInput.value = "";
      enter(result.accountId);
    } catch {
      showCreationError(AUTH_FAILURES.CREATE);
    } finally {
      begin.disabled = entering;
    }
  });
  setMode(false);

  const auth: Auth = {
    get restoring() {
      return restoration !== null;
    },
    switchAccount,
    show(message = "", needsReload = false) {
      if (reloadRequired || (switchingAccount && !needsReload)) return;
      closeRestoration();
      entering = false;
      closeCreation();
      root.hidden = false;
      if (needsReload) {
        reloadRequired = true;
        cancelUsernameCheck();
        credentials.hidden = true;
        form.hidden = true;
        passwordInput.value = confirmInput.value = "";
        if (message) $(updateCard, ".auth-caption").textContent = message;
        updateCard.hidden = false;
        return;
      }
      if (play) return showView("modes", message);
      showView("form");
      setMode(false);
      showError(message);
    },
    hide() {
      if (reloadRequired || switchingAccount) return;
      closeRestoration();
      cancelUsernameCheck();
      entering = false;
      root.hidden = true;
      closeCreation();
      showEntering();
    },
    failed(message) {
      if (reloadRequired || switchingAccount) return;
      closeRestoration();
      showView("form");
      entering = false;
      closeCreation();
      showEntering();
      showError(message);
    },
    async devLogin(name) {
      if (reloadRequired) return false;
      root.hidden = false;
      showView("form");
      setMode(false);
      const result = await post("/api/dev/login", { name });
      if ("error" in result) {
        showError(ERRORS[result.error] ?? AUTH_FAILURES.DEV_SIGN_IN);
        return false;
      }
      enter(result.accountId);
      return true;
    },
    async resume(probe, prefetch) {
      if (reloadRequired) return false;
      closeRestoration();
      const controller = new AbortController();
      restoration = controller;
      entering = false;
      closeCreation();
      root.hidden = false;
      setMode(false);
      passwordInput.value = confirmInput.value = "";
      showView("restoration");
      restorationStatus.replaceChildren();
      restorationError.textContent = "";
      try {
        const body = await probe;
        if (restoration !== controller) return false;
        prefetch(body && typeof body === "object" && "shard" in body && typeof body.shard === "string" ? body.shard : null);
        if (sessionName(body) === null) {
          closeRestoration();
          showView("choice");
          return false;
        }
        if (!body || typeof body !== "object" || !("username" in body) || typeof body.username !== "string" ||
          !("accountId" in body) || typeof body.accountId !== "string" || body.accountId.length === 0)
          throw new Error("Session identity unavailable");
        usernameInput.value = body.username;
        const identity = document.createElement("strong");
        identity.textContent = body.username;
        restorationStatus.replaceChildren("Account: ", identity);
        enter(body.accountId);
        return true;
      } catch {
        if (restoration !== controller) return false;
        closeRestoration();
        showView("form");
        showError(AUTH_FAILURES.UNREACHABLE);
        return false;
      }
    },
  };
  return auth;
}
