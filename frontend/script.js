// ======================================================
// Global Variables
// ======================================================

const page = document.body.dataset.page;
const JWT_STORAGE_KEY = "jwt";
// The app name and logo are fixed on every page. Settings never change them.
const APP_NAME = "Entry Desk";
const APP_LOGO = "/static/logo.png";

// ======================================================
// Common Utility Functions
// ======================================================

function getAuthToken() {
    return sessionStorage.getItem(JWT_STORAGE_KEY);
}

function clearAuthToken() {
    sessionStorage.removeItem(JWT_STORAGE_KEY);
}

function decodeJwtPayload(token) {
    try {
        const base64Url = token.split(".")[1];
        const base64 = base64Url.replace(/-/g, "+").replace(/_/g, "/");
        const padded = base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), "=");
        return JSON.parse(atob(padded));
    } catch (err) {
        return null;
    }
}

function isTokenExpired(token) {
    const payload = decodeJwtPayload(token);
    if (!payload || !payload.exp) return true;
    return Date.now() >= payload.exp * 1000;
}

function wasPageRefreshed() {
    const [entry] = performance.getEntriesByType("navigation");
    return Boolean(entry && entry.type === "reload");
}

// Wraps fetch() to attach the admin JWT (when present) and to
// automatically log the admin out if the server reports the
// token is missing/invalid/expired.
async function authFetch(url, options = {}) {
    const token = getAuthToken();
    const headers = new Headers(options.headers || {});
    if (token) headers.set("Authorization", `Bearer ${token}`);

    const response = await fetch(url, { ...options, headers });
    if (response.status === 401) {
        clearAuthToken();
        queueToast("error", "Your session expired. Please log in again.");
        window.location.reload();
        throw new Error("Session expired. Please log in again.");
    }
    return response;
}

function setMessage(element, message, type = "") {
    if (!element) return;
    element.textContent = message;
    element.className = "inline-message";
    if (type) {
        element.classList.add(type);
    }
}

function escapeHtml(value) {
    return String(value)
        .replaceAll("&", "&amp;")
        .replaceAll("<", "&lt;")
        .replaceAll(">", "&gt;")
        .replaceAll('"', "&quot;")
        .replaceAll("'", "&#39;");
}

function buildGuestQrUrl(guest) {
    return `/qr/${encodeURIComponent(guest.token)}`;
}

function setButtonLoading(button, isLoading, loadingLabel = "Loading...") {
    if (!button) return;

    const label = button.querySelector(".button-label");
    if (label) {
        if (!button.dataset.defaultLabel) {
            button.dataset.defaultLabel = label.textContent;
        }
        label.textContent = isLoading ? loadingLabel : button.dataset.defaultLabel;
    }

    button.disabled = isLoading;
    button.classList.toggle("is-loading", isLoading);
}

async function parseJsonResponse(response) {
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
        const detail = data.detail || "Something went wrong. Please try again.";
        throw new Error(detail);
    }
    return data;
}

function formatDate(value) {
    if (!value) return "—";

    const normalizedValue =
        typeof value === "string" && !/(Z|[+\-]\d{2}:\d{2})$/.test(value)
            ? `${value}Z`
            : value;

    const localDate = new Date(normalizedValue);
    if (Number.isNaN(localDate.getTime())) {
        return String(value);
    }

    return localDate.toLocaleString("en-IN", {
        day: "numeric",
        month: "short",
        hour: "numeric",
        minute: "2-digit",
        hour12: true,
    });
}

// ======================================================
// Toast Notifications
// ======================================================
// showToast(type, message, options) — type: success | error | warning | info
// Each type has its own colour, icon, title, ARIA role and display time.
// Works on every screen size: top-right card on tablets/desktops, full-width
// card under the header on phones (safe-area aware, swipe to dismiss).

const TOAST_ICONS = {
    success: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
    error: '<circle cx="12" cy="12" r="9"/><path d="M15 9l-6 6M9 9l6 6"/>',
    warning: '<path d="M12 4 2.8 19.5h18.4z"/><path d="M12 10v4.5M12 17.4v.1"/>',
    info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5.5M12 7.6v.1"/>',
};
const TOAST_TYPES = {
    success: { title: "Success", duration: 3800 },
    error: { title: "Error", duration: 6500 },
    warning: { title: "Warning", duration: 5500 },
    info: { title: "Info", duration: 4200 },
};
const TOAST_MAX_VISIBLE = 4;
const TOAST_PENDING_KEY = "pendingToast";

function getToastRegion() {
    let region = document.getElementById("toastRegion");
    if (!region) {
        region = document.createElement("div");
        region.id = "toastRegion";
        region.className = "toast-region";
        region.setAttribute("aria-label", "Notifications");
        document.body.appendChild(region);
    }
    return region;
}

function dismissToast(toast) {
    if (!toast || toast.dataset.leaving) return;
    toast.dataset.leaving = "true";
    clearTimeout(toast._timer);
    toast.classList.add("is-leaving");
    const remove = () => toast.remove();
    toast.addEventListener("transitionend", remove, { once: true });
    window.setTimeout(remove, 400);
}

function showToast(type, message, options = {}) {
    if (!message) return null;
    if (!TOAST_TYPES[type]) type = "info";
    const text = String(message);
    const region = getToastRegion();
    const duration = options.duration ?? TOAST_TYPES[type].duration;

    // Same message already on screen: keep one card and restart its timer.
    const existing = [...region.children].find((node) => node.dataset.key === `${type}|${text}` && !node.dataset.leaving);
    if (existing) {
        existing.classList.remove("is-bump");
        void existing.offsetWidth;
        existing.classList.add("is-bump");
        existing._restart?.();
        return existing;
    }

    const toast = document.createElement("div");
    toast.className = `toast toast--${type}`;
    toast.dataset.key = `${type}|${text}`;
    toast.setAttribute("role", type === "error" || type === "warning" ? "alert" : "status");
    toast.innerHTML = `
        <span class="toast__icon" aria-hidden="true"><svg viewBox="0 0 24 24">${TOAST_ICONS[type]}</svg></span>
        <div class="toast__body"><strong class="toast__title"></strong><p class="toast__text"></p></div>
        <button type="button" class="toast__close" aria-label="Dismiss notification"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg></button>
        <span class="toast__bar" aria-hidden="true"></span>`;
    toast.querySelector(".toast__title").textContent = options.title || TOAST_TYPES[type].title;
    toast.querySelector(".toast__text").textContent = text;
    toast.style.setProperty("--toast-duration", `${duration}ms`);

    // Auto-dismiss timer that pauses while the person hovers, touches or focuses the toast.
    let remaining = duration;
    let startedAt = 0;
    const start = () => {
        if (!duration) return;
        clearTimeout(toast._timer);
        startedAt = Date.now();
        toast._timer = window.setTimeout(() => dismissToast(toast), remaining);
        toast.classList.remove("is-paused");
    };
    const pause = () => {
        if (!duration || toast.dataset.leaving) return;
        clearTimeout(toast._timer);
        remaining = Math.max(remaining - (Date.now() - startedAt), 600);
        toast.classList.add("is-paused");
    };
    toast._restart = () => {
        remaining = duration;
        const bar = toast.querySelector(".toast__bar");
        bar.style.animation = "none";
        void bar.offsetWidth;
        bar.style.animation = "";
        start();
    };
    toast.addEventListener("mouseenter", pause);
    toast.addEventListener("mouseleave", start);
    toast.addEventListener("focusin", pause);
    toast.addEventListener("focusout", start);
    toast.querySelector(".toast__close").addEventListener("click", () => dismissToast(toast));

    // Swipe sideways to dismiss on touch screens.
    let touchX = null;
    toast.addEventListener("touchstart", (event) => {
        touchX = event.touches[0].clientX;
        toast.classList.add("is-dragging");
        pause();
    }, { passive: true });
    toast.addEventListener("touchmove", (event) => {
        if (touchX === null) return;
        const dx = event.touches[0].clientX - touchX;
        toast.style.transform = `translateX(${dx}px)`;
        toast.style.opacity = String(Math.max(0.2, 1 - Math.abs(dx) / 260));
    }, { passive: true });
    const endTouch = (event) => {
        if (touchX === null) return;
        const dx = (event.changedTouches?.[0]?.clientX ?? touchX) - touchX;
        touchX = null;
        toast.classList.remove("is-dragging");
        if (Math.abs(dx) > 70) {
            toast.style.transform = `translateX(${dx > 0 ? 120 : -120}%)`;
            toast.style.opacity = "0";
            dismissToast(toast);
        } else {
            toast.style.transform = "";
            toast.style.opacity = "";
            start();
        }
    };
    toast.addEventListener("touchend", endTouch);
    toast.addEventListener("touchcancel", endTouch);

    region.appendChild(toast);
    while (region.children.length > TOAST_MAX_VISIBLE) dismissToast(region.firstElementChild);
    window.requestAnimationFrame(() => toast.classList.add("is-visible"));
    start();
    return toast;
}

// Shows a toast for something that happens right before a page reload
// (log out, lock page, expired session). It appears after the reload.
function queueToast(type, message) {
    try { sessionStorage.setItem(TOAST_PENDING_KEY, JSON.stringify({ type, message })); } catch (error) { /* optional */ }
}

function flushQueuedToast() {
    try {
        const raw = sessionStorage.getItem(TOAST_PENDING_KEY);
        if (!raw) return;
        sessionStorage.removeItem(TOAST_PENDING_KEY);
        const { type, message } = JSON.parse(raw);
        showToast(type, message);
    } catch (error) { /* ignore */ }
}

// Inline message (kept as before) + a toast for success / error / warning results.
function notify(element, message, type = "", options) {
    setMessage(element, message, type);
    if (type === "success" || type === "error" || type === "warning") showToast(type, message, options);
}

window.addEventListener("offline", () => showToast("warning", "You are offline. Changes can't be saved until you reconnect.", { duration: 7000 }));
window.addEventListener("online", () => showToast("success", "You're back online."));

// ======================================================
// UI Helpers
// ======================================================

function playToneSequence(sequence) {
    try {
        const AudioContextClass = window.AudioContext || window.webkitAudioContext;
        if (!AudioContextClass) return;

        const audioContext = new AudioContextClass();
        let currentTime = audioContext.currentTime;

        sequence.forEach(({ frequency, duration, type = "sine", gap = 0.05 }) => {
            const oscillator = audioContext.createOscillator();
            const gainNode = audioContext.createGain();

            oscillator.type = type;
            oscillator.frequency.value = frequency;
            gainNode.gain.setValueAtTime(0.0001, currentTime);
            gainNode.gain.exponentialRampToValueAtTime(0.085, currentTime + 0.01);
            gainNode.gain.exponentialRampToValueAtTime(0.0001, currentTime + duration);

            oscillator.connect(gainNode);
            gainNode.connect(audioContext.destination);

            oscillator.start(currentTime);
            oscillator.stop(currentTime + duration);
            currentTime += duration + gap;
        });

        window.setTimeout(() => {
            audioContext.close().catch(() => {});
        }, Math.max((currentTime - audioContext.currentTime + 0.1) * 1000, 150));
    } catch (error) {
        console.debug("Audio feedback unavailable.", error);
    }
}

function vibratePattern(pattern) {
    if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
        navigator.vibrate(pattern);
    }
}

function playScannerFeedback(status) {
    const soundEnabled = !appConfig || appConfig.scanner_sound !== false;
    const vibrationEnabled = !appConfig || appConfig.scanner_vibration !== false;
    if (status === "VALID") {
        if (soundEnabled) playToneSequence([{ frequency: 880, duration: 0.1, gap: 0.02 }]);
        if (vibrationEnabled) vibratePattern(80);
        return;
    }

    if (status === "USED") {
        if (soundEnabled) playToneSequence([
            { frequency: 540, duration: 0.1, gap: 0.03 },
            { frequency: 420, duration: 0.12, gap: 0.02 },
        ]);
        if (vibrationEnabled) vibratePattern(180);
        return;
    }

    if (soundEnabled) playToneSequence([
        { frequency: 240, duration: 0.12, type: "square", gap: 0.03 },
        { frequency: 180, duration: 0.24, type: "square", gap: 0.02 },
    ]);
    if (vibrationEnabled) vibratePattern(320);
}

// Powers the "Lock Pages Now" button on the Settings page (and any other
// page that includes a [data-lock-session] control).
function enableSessionLockButtons() {
    document.querySelectorAll("[data-lock-session]").forEach((button) => {
        button.addEventListener("click", () => {
            clearAuthToken();
            queueToast("info", "Pages locked. Enter the password to continue.");
            window.location.reload();
        });
    });
}

// Shows the "Continue your session?" modal after a detected page
// refresh while a still-valid JWT exists. Reuses the existing
// auth-overlay / auth-card / glass-panel / primary-button /
// secondary-button styling so no new CSS or redesign is needed.
function showSessionContinueModal({ onContinue, onLogout }) {
    document.getElementById("sessionContinueOverlay")?.remove();

    const overlay = document.createElement("div");
    overlay.id = "sessionContinueOverlay";
    overlay.className = "auth-overlay";
    overlay.style.display = "grid";
    overlay.innerHTML = `
        <div class="auth-card">
            <img src="/static/logo.png" alt="">
            <h2>Welcome Back</h2>
            <p>Your session is still active.</p>
            <div class="auth-form">
                <button type="button" id="sessionContinueButton" class="btn btn--primary btn--block">Continue</button>
                <button type="button" id="sessionLogoutButton" class="btn btn--block">Log Out</button>
            </div>
        </div>
    `;
    document.body.appendChild(overlay);

    document.getElementById("sessionContinueButton").addEventListener("click", () => {
        overlay.remove();
        onContinue();
    });
    document.getElementById("sessionLogoutButton").addEventListener("click", () => {
        overlay.remove();
        onLogout();
    });
}

function addPasswordToggle(input) {
    if (!input || input.parentElement.classList.contains("password-wrap")) return;
    const wrap = document.createElement("span");
    wrap.className = "password-wrap";
    input.parentElement.insertBefore(wrap, input);
    wrap.append(input);
    const toggle = document.createElement("button");
    toggle.type = "button";
    toggle.className = "password-toggle";
    toggle.textContent = "Show";
    toggle.setAttribute("aria-label", "Show password");
    toggle.addEventListener("click", () => {
        const reveal = input.type === "password";
        input.type = reveal ? "text" : "password";
        toggle.textContent = reveal ? "Hide" : "Show";
        toggle.setAttribute("aria-label", reveal ? "Hide password" : "Show password");
        input.focus();
    });
    wrap.append(toggle);
}

function protectPage(onAuthorized) {
    const overlay = document.getElementById("loginOverlay");
    const form = document.getElementById("authForm");
    const passwordInput = document.getElementById("authPassword");
    const error = document.getElementById("authError");
    const mainContent = document.getElementById("mainContent");
    const submitButton = form?.querySelector('button[type="submit"]');
    let initialized = false;

    function showMainContent() {
        document.body.classList.add("auth-ready");
        if (mainContent) {
            mainContent.style.display = "block";
            mainContent.setAttribute("aria-hidden", "false");
        }
        if (overlay) {
            overlay.style.display = "none";
            overlay.hidden = true;
        }
        if (!initialized) {
            initialized = true;
            onAuthorized();
        }
    }

    function showLoginOverlay() {
        document.body.classList.remove("auth-ready");
        if (mainContent) {
            mainContent.style.display = "none";
            mainContent.setAttribute("aria-hidden", "true");
        }
        if (overlay) {
            overlay.hidden = false;
            overlay.style.display = "grid";
        }
        window.setTimeout(() => passwordInput?.focus(), 120);
    }

    if (!overlay || !form || !passwordInput || !mainContent) {
        showMainContent();
        return;
    }

    addPasswordToggle(passwordInput);
    const existingToken = getAuthToken();

    if (existingToken && !isTokenExpired(existingToken)) {
        if (wasPageRefreshed()) {
            showSessionContinueModal({
                onContinue: showMainContent,
                onLogout: () => {
                    clearAuthToken();
                    showLoginOverlay();
                    showToast("info", "You have been logged out.");
                },
            });
        } else {
            showMainContent();
        }
    } else {
        clearAuthToken();
        showLoginOverlay();
    }

    form.addEventListener("submit", async (event) => {
        event.preventDefault();
        if (error) error.textContent = "";
        if (submitButton) submitButton.disabled = true;

        try {
            const response = await fetch("/login", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ password: passwordInput.value }),
            });

            if (!response.ok) {
                throw new Error("Incorrect Password");
            }

            const data = await response.json();
            sessionStorage.setItem(JWT_STORAGE_KEY, data.access_token);
            passwordInput.value = "";
            showMainContent();
            showToast("success", "Signed in successfully.");
        } catch (err) {
            clearAuthToken();
            if (error) error.textContent = "That password isn't right. Try again.";
            showToast("error", "Incorrect password. Please try again.");
            passwordInput.select();
        } finally {
            if (submitButton) submitButton.disabled = false;
        }
    });
}

// ======================================================
// Registration Page
// ======================================================

let appConfig = null;

// The server marks a freshly served page with `html.app-loading` (see `render_page` in main.py) so the
// built-in defaults are never painted while this script is still downloading. Called as soon as the
// settings have been applied; a timer in the page's head removes the class too if this never runs.
function revealApp() {
    document.documentElement.classList.remove("app-loading");
}

async function loadPublicConfig() {
    // Apply the last known settings synchronously first. This prevents the
    // default event name, description, logo, and theme from flashing on refresh.
    try {
        const cached = localStorage.getItem("entryDeskPublicConfig");
        if (cached) {
            const parsed = JSON.parse(cached);
            if (parsed && typeof parsed === "object") {
                appConfig = parsed;
                applyAppConfig();
                revealApp();
            }
        }
    } catch (error) {
        // Ignore unavailable or invalid local cache and load from the server.
    }

    try {
        const response = await fetch("/public-config", {
            cache: "no-store",
            headers: { "Cache-Control": "no-cache" }
        });
        if (response.ok) {
            const freshConfig = await response.json();
            if (freshConfig && typeof freshConfig === "object") {
                appConfig = freshConfig;
                try {
                    localStorage.setItem("entryDeskPublicConfig", JSON.stringify(freshConfig));
                } catch (error) {
                    // Storage may be disabled or full; the app still works.
                }
            }
        }
    } catch (error) {
        console.warn("Could not refresh event settings; using cached settings or page defaults.", error);
    }
    applyAppConfig();
    revealApp();
}

// Sets the event's brand colour. Hover/tint shades are derived in CSS, and the
// text colour on brand buttons flips to dark when the colour is light.
function applyBrandColor(color) {
    const root = document.documentElement;
    root.style.setProperty("--brand", color);
    const hex = /^#([0-9a-f]{6})$/i.exec(color);
    if (!hex) return;
    const [r, g, b] = [0, 2, 4]
        .map((i) => parseInt(hex[1].slice(i, i + 2), 16) / 255)
        .map((c) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)));
    const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    root.style.setProperty("--on-brand", luminance > 0.42 ? "#102033" : "#ffffff");
}

function applyAppConfig() {
    if (!appConfig) return;
    const cfg = appConfig;
    applyBrandColor(cfg.brand_color || "#0b6fb8");
    if (cfg.theme) applyTheme(cfg.theme);
    // The app name and logo are fixed (APP_NAME and APP_LOGO) on every page and never come from settings.
    document.querySelectorAll(".brand").forEach((brand) => {
        const img = brand.querySelector("img");
        if (img) img.src = APP_LOGO;
        const nameNode = brand.querySelector(".brand-name");
        if (nameNode) nameNode.textContent = APP_NAME;
    });
    document.querySelectorAll(".ticket-head img, .auth-card > img").forEach((img) => { img.src = APP_LOGO; });
    document.querySelectorAll(".ticket-head strong").forEach((node) => { node.textContent = APP_NAME; });
    document.querySelectorAll(".ticket-head span").forEach((node) => node.textContent = cfg.organization_name || "");
    if (page === "registration") {
        const heading = document.querySelector(".page-head h1");
        const description = document.querySelector(".page-head p");
        if (heading) heading.textContent = cfg.event_name || "Register a Participant";
        if (description) {
            description.textContent = cfg.event_description || "Register to receive a QR entry pass.";
            description.parentElement.querySelector(".event-meta")?.remove();
            const meta = document.createElement("div");
            meta.className = "event-meta";
            const icon = (d) => `<svg viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
            if (cfg.event_date) {
                const label = formatDateValue(cfg.event_date, DATE_DEFAULT_FORMAT);
                const span = document.createElement("span");
                span.innerHTML = icon('<path d="M7 3v3M17 3v3M4 9h16M5 5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z"/>');
                span.append(label);
                meta.append(span);
            }
            if (cfg.event_location) {
                const span = document.createElement("span");
                span.innerHTML = icon('<path d="M12 21s7-5.6 7-11a7 7 0 1 0-14 0c0 5.4 7 11 7 11z"/><circle cx="12" cy="10" r="2.5"/>');
                span.append(cfg.event_location);
                meta.append(span);
            }
            if (meta.children.length) description.after(meta);
        }
        renderCustomRegistrationFields(cfg.custom_fields || []);
        const form = document.getElementById("registrationForm");
        if (form && cfg.registration_open === false) {
            form.querySelectorAll("input, select, button").forEach((el) => el.disabled = true);
            const message = document.getElementById("registrationMessage");
            if (message) notify(message, "Registration is currently closed.", "warning");
        }
    }
    if (page === "scanner") {
        const heading = document.querySelector(".page-head h1");
        const description = document.querySelector(".page-head p");
        if (heading) heading.textContent = "Scan Entry Passes";
        if (description) description.textContent = `Checking in guests for ${cfg.event_name || "the event"}. Each pass works once.`;
    }
    const titlePrefix = { home: "Home", registration: "Register", scanner: "Scanner", dashboard: "Dashboard", settings: "Settings", notfound: "Page Not Found" }[page] || "Home";
    document.title = `${titlePrefix} - ${APP_NAME}`;
}

// Simple, clear email messages in place of the browser's technical ones.
// Returns "" when the address looks right. Keep in step with email_error() in main.py.
function emailError(value) {
    const email = String(value || "").trim();
    const example = "Example: abc@gmail.com";
    if (!email) return "Please enter your email address.";
    if (/\s/.test(email)) return `Remove the spaces from your email. ${example}`;
    const parts = email.split("@");
    if (parts.length === 1) return `Your email needs an “@” sign. ${example}`;
    if (parts.length > 2) return `Use only one “@” sign. ${example}`;
    const [name, domain] = parts;
    if (!name) return `Type your email name before “@”. ${example}`;
    if (!domain) return `Type the part after “@”, like gmail.com.`;
    if (!domain.includes(".")) return `Add a dot after “@”, like gmail.com.`;
    if (email.includes("..") || name.startsWith(".") || name.endsWith(".") || domain.startsWith(".") || domain.endsWith(".")) return `Check the dots in your email. ${example}`;
    if (!/^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+$/.test(name) || !/^([A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?\.)+[A-Za-z]{2,}$/.test(domain)) return `This email doesn't look right. ${example}`;
    return "";
}

function setEmailMessage(input) {
    if (!input || input.type !== "email") return;
    input.setCustomValidity(input.value.trim() || input.required ? emailError(input.value) : "");
}

// Covers every email box (registration and dashboard edit). The click check runs
// before the browser validates the form, including when Enter is pressed.
document.addEventListener("input", (event) => setEmailMessage(event.target));
document.addEventListener("click", (event) => {
    const button = event.target.closest && event.target.closest("button, input[type=submit]");
    if (button && button.type === "submit" && button.form) button.form.querySelectorAll("input[type=email]").forEach(setEmailMessage);
}, true);

// Label text for the Edit popup; required fields get a red * after it.
function requiredLabel(field) {
    const text = escapeHtml(field.label || field.key || "");
    // One inline span so the label is a single grid item: the star stays on the same line as the text.
    return field.required && field.type !== "checkbox" ? `<span>${text}<span class="required-mark" aria-hidden="true">*</span></span>` : text;
}

function renderCustomRegistrationFields(fields) {
    const form = document.getElementById("registrationForm");
    if (!form) return;
    form.querySelectorAll("[data-custom-registration-field]").forEach((node) => node.remove());
    const submit = document.getElementById("registrationSubmit");
    const makeInput = (field, key) => {
        const wrapper = document.createElement("label");
        wrapper.className = `field ${field.width === "half" ? "configured-half" : field.width === "third" ? "configured-third" : "configured-full"}`;
        wrapper.dataset.customRegistrationField = "true";
        if (field.required && field.type !== "checkbox") {
            // Required fields get a red * after the label (shared look with the Edit popup).
            const labelText = document.createElement("span");
            const mark = document.createElement("span");
            mark.className = "required-mark"; mark.setAttribute("aria-hidden", "true"); mark.textContent = "*";
            labelText.append(document.createTextNode(field.label || key), mark);
            wrapper.append(labelText);
        } else {
            wrapper.append(document.createTextNode(field.label || key));
        }
        let input;
        const type = field.type || "text";
        if (type === "select") {
            input = document.createElement("select");
            const placeholder = document.createElement("option"); placeholder.value = ""; placeholder.textContent = field.placeholder || `Select ${String(field.label || key).toLowerCase()}`; placeholder.disabled = true; placeholder.defaultSelected = true; placeholder.selected = true; input.append(placeholder);
            const options = field.options || [];
            options.forEach((value) => { const option = document.createElement("option"); option.value = value; option.textContent = value; input.append(option); });
        } else if (type === "textarea") {
            input = document.createElement("textarea"); input.rows = 3;
        } else {
            input = document.createElement("input"); input.type = ["text","email","tel","number","date","url","checkbox"].includes(type) ? type : "text";
        }
        input.name = `custom_${key}`;
        input.dataset.customKey = key;
        input.required = Boolean(field.required && type !== "checkbox");
        if (type !== "checkbox") input.placeholder = field.placeholder || DEFAULT_PLACEHOLDERS[type] || "";
        if (type === "checkbox") { input.value = "true"; input.required = false; input.checked = false; } // a checkbox is never required: unticked = false, ticked = true
        if (!["date", "select", "checkbox"].includes(type) && field.min_length) input.minLength = Number(field.min_length);
        if (!["date", "select", "checkbox"].includes(type) && field.max_length) input.maxLength = Number(field.max_length);
        if (field.min !== null && field.min !== undefined && field.min !== "") input.min = field.min;
        if (field.max !== null && field.max !== undefined && field.max !== "") input.max = field.max;
        if (field.pattern && !["date", "select", "email", "checkbox"].includes(type)) input.pattern = field.pattern;
        if (type === "tel") {
            // Phone: exactly 10 digits typed by the user; "+91" is only added when displayed.
            input.inputMode = "numeric"; input.autocomplete = "tel-national";
            input.minLength = 10; input.removeAttribute("maxlength"); input.pattern = "[0-9]{10}";
            input.title = "Enter exactly 10 digits";
            input.addEventListener("input", (event) => limitToPhoneDigits(input, event));
        }
        wrapper.append(input);
        if (type === "checkbox") {
            // Shows the false text while unticked and the true text while ticked.
            const state = document.createElement("span");
            state.className = "checkbox-state";
            state.textContent = checkboxText(field, input.checked);
            input.addEventListener("change", () => { state.textContent = checkboxText(field, input.checked); });
            wrapper.append(state);
        }
        if (field.help_text && type !== "date" && type !== "select" && type !== "checkbox") { const small = document.createElement("small"); small.textContent = field.help_text; wrapper.append(small); }
        form.insertBefore(wrapper, submit);
        if (type === "date") enhanceDateInput(input, field.pattern);
    };
    fields.forEach((field) => { if (field && field.key && field.label) makeInput(field, field.key); });
}

// ---------------------------------------------------------------------------
// Custom registration fields (Settings page)
// The list shown in Settings is rendered from `customFieldsState`. Fields are
// created / edited / removed through modal dialogs and are saved to the server
// immediately after the user confirms (GET + PUT /api/settings).
// ---------------------------------------------------------------------------
// One-click validation patterns offered under "Custom Validation Pattern". Each `pattern` is
// written to the existing `pattern` property, so it must work in an HTML pattern attribute
// (full-string match, "v" flag: a literal hyphen is escaped) and in Python `re.fullmatch`.
const PATTERN_PRESETS = [
    { id: "digits", label: "0-9", hint: "Numbers only", pattern: "[0-9]+" },
    { id: "upper", label: "A-Z", hint: "Uppercase letters only", pattern: "[A-Z]+" },
    { id: "lower", label: "a-z", hint: "Lowercase letters only", pattern: "[a-z]+" },
    { id: "upper-lower", label: "A-Z & a-z", hint: "Uppercase and lowercase letters", pattern: "[A-Za-z]+" },
    { id: "digits-upper", label: "0-9 & A-Z", hint: "Numbers and uppercase letters", pattern: "[0-9A-Z]+" },
    { id: "digits-lower", label: "0-9 & a-z", hint: "Numbers and lowercase letters", pattern: "[0-9a-z]+" },
    { id: "upper-lower-digits", label: "A-Z & a-z & 0-9", hint: "Letters and numbers", pattern: "[A-Za-z0-9]+" },
    { id: "alnum-underscore", label: "Numbers + Letters + _", hint: "Letters, numbers and underscore", pattern: "[A-Za-z0-9_]+" },
    { id: "alnum-hyphen", label: "Numbers + Letters + -", hint: "Letters, numbers and hyphen", pattern: "[A-Za-z0-9\\-]+" },
    { id: "alnum-underscore-hyphen", label: "Numbers + Letters + _ -", hint: "Letters, numbers, underscore and hyphen", pattern: "[A-Za-z0-9_\\-]+" },
    { id: "email-chars", label: "Email Characters", hint: "Common email-compatible characters", pattern: "[A-Za-z0-9._%+\\-@]+" }
];
// Date fields: the "pattern" property holds a display format token instead of a regex.
// Values are always stored as ISO (YYYY-MM-DD) so the native date picker keeps working;
// the chosen format is applied when the date is shown. Blank = ISO (YYYY-MM-DD).
const DATE_FORMAT_PRESETS = [
    { id: "ymd-dash", label: "YYYY-MM-DD", hint: "e.g. 2026-12-31", pattern: "YYYY-MM-DD" },
    { id: "dmy-dash", label: "DD-MM-YYYY", hint: "e.g. 31-12-2026", pattern: "DD-MM-YYYY" },
    { id: "dmy-slash", label: "DD/MM/YYYY", hint: "e.g. 31/12/2026", pattern: "DD/MM/YYYY" },
    { id: "ymd-slash", label: "YYYY/MM/DD", hint: "e.g. 2026/12/31", pattern: "YYYY/MM/DD" },
    { id: "dmy-dot", label: "DD.MM.YYYY", hint: "e.g. 31.12.2026", pattern: "DD.MM.YYYY" },
    { id: "ymd-dot", label: "YYYY.MM.DD", hint: "e.g. 2026.12.31", pattern: "YYYY.MM.DD" },
    { id: "d-month-y", label: "DD-Month Name-YYYY", hint: "e.g. 31-Dec-2026", pattern: "DD-Month Name-YYYY" },
    { id: "y-month-d", label: "YYYY-Month Name-DD", hint: "e.g. 2026-Dec-31", pattern: "YYYY-Month Name-DD" }
];
const DATE_FORMAT_VALUES = DATE_FORMAT_PRESETS.map((preset) => preset.pattern);
const DATE_DEFAULT_PLACEHOLDER = "Enter date";
// Default placeholder per input type (dropdown and checkbox have none). Keep in sync with DEFAULT_PLACEHOLDERS in main.py.
const DEFAULT_PLACEHOLDERS = {
    text: "Enter your text",
    textarea: "Enter your text",
    number: "Enter your number",
    tel: "Enter your phone number",
    date: DATE_DEFAULT_PLACEHOLDER,
    email: "Enter your email",
    url: "Enter URL"
};
// Shown when a date field has no format chosen (and for the Event date in Settings).
const DATE_DEFAULT_FORMAT = "DD-Month Name-YYYY";
const MONTH_ABBREVIATIONS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
function formatDateValue(value, format) {
    const text = String(value ?? "").trim();
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
    if (!match) return text;
    if (!DATE_FORMAT_VALUES.includes(format)) format = DATE_DEFAULT_FORMAT;
    const [, year, month, day] = match;
    const monthName = MONTH_ABBREVIATIONS[Number(month) - 1] || month;
    return format.replace("YYYY", year).replace("Month Name", monthName).replace("MM", month).replace("DD", day);
}
// Length of the longest text a date format can produce (month names are 3 letters, so every
// date in one format has the same length). A blank format means ISO YYYY-MM-DD (10).
function dateFormatLength(format) {
    return formatDateValue("2026-12-31", format).length;
}
// Turns a native <input type="date"> into one that shows its value in `format` (for example
// 31-12-2026) while the calendar picker keeps working. The native input stays in the page with
// its name / data attributes and always holds the ISO value (YYYY-MM-DD), so forms, FormData and
// the API are unchanged; it is stretched invisibly over a read-only text box that shows the
// formatted date. Setting `.value` from code or resetting the form refreshes the text box.
function enhanceDateInput(dateInput, format) {
    if (!dateInput || dateInput.dataset.dateEnhanced) return;
    dateInput.dataset.dateEnhanced = "true";
    const shell = document.createElement("span");
    shell.className = "date-input";
    const display = document.createElement("input");
    display.type = "text";
    display.className = "date-input__display";
    display.readOnly = true;
    display.tabIndex = -1;
    display.autocomplete = "off";
    display.placeholder = dateInput.getAttribute("placeholder") || DATE_DEFAULT_PLACEHOLDER;
    display.setAttribute("aria-hidden", "true");
    dateInput.classList.add("date-input__native");
    dateInput.before(shell);
    // The native input comes first so a surrounding <label> focuses it, not the text box.
    shell.append(dateInput, display);
    const sync = () => { display.value = formatDateValue(dateInput.value, format); };
    const nativeValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value");
    Object.defineProperty(dateInput, "value", {
        configurable: true,
        get() { return nativeValue.get.call(this); },
        set(next) { nativeValue.set.call(this, next); sync(); }
    });
    dateInput.addEventListener("input", sync);
    dateInput.addEventListener("change", sync);
    dateInput.addEventListener("click", () => { try { dateInput.showPicker(); } catch (error) { /* picker opens natively */ } });
    if (dateInput.form) dateInput.form.addEventListener("reset", () => setTimeout(sync, 0));
    sync();
}
// Phone ("tel") fields are fixed: exactly 10 digits. The editor hides the length and pattern
// controls for them and the dashboard displays the stored 10 digits with a +91 prefix.
const CHECKBOX_DEFAULT_TRUE_TEXT = "Yes";
const CHECKBOX_DEFAULT_FALSE_TEXT = "No";
// Text shown for a checkbox value: the field's own true / false text (default Yes / No).
function checkboxText(field, value) {
    return value === true ? ((field && field.true_text) || CHECKBOX_DEFAULT_TRUE_TEXT) : ((field && field.false_text) || CHECKBOX_DEFAULT_FALSE_TEXT);
}
const PHONE_FIELD_RULES = { min_length: 10, max_length: 10, pattern: "[0-9]+" };
function formatPhoneWithCountryCode(value) {
    const text = String(value ?? "").trim();
    if (!text || text.startsWith("+")) return text;
    return /^[0-9]{10}$/.test(text) ? `+91 ${text}` : text;
}
// Keeps a phone input to digits only, at most 10. A pasted "+91 …" / "0…" number loses its
// prefix first (no maxlength attribute, so the browser does not cut a pasted value short).
function limitToPhoneDigits(input, event) {
    let digits = input.value.replace(/\D/g, "");
    if (event && event.inputType === "insertFromPaste") {
        if (digits.length === 12 && digits.startsWith("91")) digits = digits.slice(2);
        else if (digits.length === 11 && digits.startsWith("0")) digits = digits.slice(1);
    }
    digits = digits.slice(0, 10);
    if (input.value !== digits) input.value = digits;
}
let customFieldsState = [];
const CUSTOM_FIELD_MAX = 30;
const CUSTOM_FIELD_RESERVED_KEYS = ["name", "extra_data"];

function cloneFields(fields) {
    return JSON.parse(JSON.stringify(Array.isArray(fields) ? fields : []));
}

// Generic Confirm / Cancel dialog (same overlay + card styling as the other
// modals). Resolves true on Confirm and false on Cancel or Escape.
function showConfirmDialog(options) {
    return buildConfirmDialog(options);
}

function buildConfirmDialog({ title, message, confirmLabel = "Confirm", cancelLabel = "Cancel", danger = false, confirmFirst = false, extraLabel = "" }) {
    return new Promise((resolve) => {
        const previouslyFocused = document.activeElement;
        const overlay = document.createElement("div");
        overlay.className = "auth-overlay cf-overlay cf-overlay--confirm";
        overlay.innerHTML = `<section class="auth-card cf-card cf-card--confirm" role="alertdialog" aria-modal="true" aria-labelledby="cfConfirmTitle" aria-describedby="cfConfirmText" tabindex="-1">
            <h2 id="cfConfirmTitle"></h2><p id="cfConfirmText"></p>
            <div class="page-actions cf-actions"><button type="button" class="btn" data-confirm-cancel></button><button type="button" class="btn ${danger ? "btn--danger" : "btn--primary"}" data-confirm-ok></button></div>
        </section>`;
        overlay.querySelector("#cfConfirmTitle").textContent = title;
        overlay.querySelector("#cfConfirmText").textContent = message;
        const okButton = overlay.querySelector("[data-confirm-ok]");
        const cancelButton = overlay.querySelector("[data-confirm-cancel]");
        okButton.textContent = confirmLabel;
        cancelButton.textContent = cancelLabel;
        if (confirmFirst) cancelButton.before(okButton);
        // Optional third choice (e.g. "Discard"); resolves "extra".
        if (extraLabel) {
            const extraButton = document.createElement("button");
            extraButton.type = "button";
            extraButton.className = "btn btn--danger";
            extraButton.textContent = extraLabel;
            extraButton.addEventListener("click", () => finish("extra"));
            okButton.before(extraButton);
            okButton.parentElement.style.flexWrap = "wrap";
        }
        const finish = (result) => {
            overlay.remove();
            if (previouslyFocused && typeof previouslyFocused.focus === "function" && document.contains(previouslyFocused)) previouslyFocused.focus();
            resolve(result);
        };
        okButton.addEventListener("click", () => finish(true));
        cancelButton.addEventListener("click", () => finish(false));
        overlay.addEventListener("keydown", (event) => {
            if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); finish(false); }
        });
        document.body.appendChild(overlay);
        // Destructive actions default to Cancel so a stray Enter cannot delete.
        (danger ? cancelButton : okButton).focus();
    });
}

// Import choice dialog. Buttons only (no text input), so the mobile keyboard
// never opens. Resolves "add", "replace" or "" (Cancel or Escape).
function showImportChoiceDialog(fileName) {
    return new Promise((resolve) => {
        document.activeElement?.blur();
        const overlay = document.createElement("div");
        overlay.className = "auth-overlay cf-overlay cf-overlay--confirm";
        overlay.innerHTML = `<section class="auth-card cf-card cf-card--confirm" role="dialog" aria-modal="true" aria-labelledby="cfImportTitle" tabindex="-1">
            <h2 id="cfImportTitle">Import JSON Backup</h2><p data-file-name></p>
            <p><strong>Add</strong> keeps existing data. <strong>Replace</strong> overwrites all entry records and restores app settings.</p>
            <div class="page-actions cf-actions cf-actions--stack">
                <button type="button" class="btn btn--primary" data-choice="add">A – Add</button>
                <button type="button" class="btn btn--danger" data-choice="replace">R – Replace</button>
                <button type="button" class="btn" data-choice="">C – Cancel</button>
            </div>
        </section>`;
        overlay.querySelector("[data-file-name]").textContent = fileName;
        const finish = (result) => {
            overlay.remove();
            resolve(result);
        };
        overlay.querySelectorAll("[data-choice]").forEach((button) => {
            button.addEventListener("click", () => finish(button.dataset.choice));
        });
        overlay.addEventListener("keydown", (event) => {
            if (event.key === "Escape") { event.preventDefault(); finish(""); }
        });
        document.body.appendChild(overlay);
        overlay.querySelector("section").focus();
    });
}

// Builds a field key (the id used in stored registrations) from a label.
function buildCustomFieldKey(label, existingKeys) {
    const taken = new Set(existingKeys.map((key) => String(key).toLowerCase()));
    let base = String(label).normalize("NFKD").replace(/[^A-Za-z0-9]+/g, " ").trim().split(" ").filter(Boolean)
        .map((word) => word.charAt(0).toUpperCase() + word.slice(1)).join("");
    if (!base || !/^[A-Za-z]/.test(base)) base = `Field${base}`;
    base = base.slice(0, 40);
    if (CUSTOM_FIELD_RESERVED_KEYS.includes(base.toLowerCase())) base = `Custom${base}`.slice(0, 40);
    let candidate = base;
    let counter = 2;
    while (taken.has(candidate.toLowerCase())) {
        const suffix = String(counter++);
        candidate = base.slice(0, 40 - suffix.length) + suffix;
    }
    return candidate;
}

function isDuplicateCustomLabel(label, fields, ignoreKey) {
    const wanted = label.trim().toLowerCase();
    if (wanted === "name") return true; // built-in field
    return fields.some((field) => field.key !== ignoreKey && String(field.label || "").trim().toLowerCase() === wanted);
}

// Normal (read-only) view: label + Edit + Remove only.
function customFieldEditorRow(field = {}) {
    const row = document.createElement("div");
    row.className = "custom-field-row custom-field-row--compact";
    row.dataset.fieldKey = field.key || "";
    row.innerHTML = `<button type="button" class="custom-field-handle" data-drag-handle>
            <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="9" cy="6" r="1.6"/><circle cx="15" cy="6" r="1.6"/><circle cx="9" cy="12" r="1.6"/><circle cx="15" cy="12" r="1.6"/><circle cx="9" cy="18" r="1.6"/><circle cx="15" cy="18" r="1.6"/></svg>
        </button>
        <span class="custom-field-label"></span>
        <div class="custom-field-actions">
            <button type="button" class="btn btn--sm" data-edit-field></button>
            <button type="button" class="btn btn--sm btn--danger" data-remove-field></button>
        </div>`;
    const label = field.label || field.key || "";
    row.querySelector(".custom-field-label").textContent = label;
    const handle = row.querySelector("[data-drag-handle]");
    handle.setAttribute("aria-label", `Reorder field ${label}. Drag to move it, or use the up and down arrow keys.`);
    handle.title = "Drag to reorder";
    const edit = row.querySelector("[data-edit-field]");
    const remove = row.querySelector("[data-remove-field]");
    edit.textContent = "Edit"; edit.setAttribute("aria-label", `Edit field ${label}`);
    remove.textContent = "Remove"; remove.setAttribute("aria-label", `Remove field ${label}`);
    return row;
}

function renderCustomFieldList() {
    const editor = document.getElementById("customFieldsEditor");
    if (!editor) return;
    editor.replaceChildren(...customFieldsState.map((field) => customFieldEditorRow(field)));
    updateCustomFieldCount();
}

// Applies a change to the custom field list on this page only. Nothing is sent to
// the server until the user clicks Save Settings.
function stageCustomFields(mutate) {
    customFieldsState = mutate(cloneFields(customFieldsState));
    renderCustomFieldList();
    markSettingsDirty();
    updateSettingsPreview();
}

// Moves one field to `newIndex` in the staged list (page only, like every other
// field change; nothing is saved until Save Settings).
function moveCustomField(key, newIndex) {
    const from = customFieldsState.findIndex((field) => field.key === key);
    if (from < 0 || newIndex < 0 || newIndex >= customFieldsState.length || newIndex === from) return false;
    stageCustomFields((list) => {
        const [moved] = list.splice(from, 1);
        list.splice(newIndex, 0, moved);
        return list;
    });
    return true;
}

// Drag-to-reorder for the Settings field list. Drag a row by its grip handle (the dots) and
// release to drop. Other rows slide aside with transforms while dragging, and the new order is
// committed once on drop through `moveCustomField`. Arrow Up / Down on the focused grip handle
// also moves a field.
function initCustomFieldReorder(editor, announce) {
    let drag = null;    // drag in progress
    let scrollFrame = 0;

    const rowsOf = () => Array.from(editor.querySelectorAll(":scope > .custom-field-row"));
    const pageY = (clientY) => clientY + window.scrollY;

    function startDrag(row, pointerId, clientY) {
        const rows = rowsOf();
        const index = rows.indexOf(row);
        if (index < 0 || rows.length < 2) return;
        const rects = rows.map((item) => {
            const rect = item.getBoundingClientRect();
            return { top: rect.top + window.scrollY, height: rect.height };
        });
        const gap = parseFloat(getComputedStyle(editor).rowGap) || 0;
        drag = { row, rows, rects, index, target: index, gap, pointerId, startY: pageY(clientY), lastClientY: clientY };
        editor.classList.add("is-reordering");
        row.classList.add("is-dragging");
        rows.forEach((item) => { if (item !== row) item.classList.add("is-shifting"); });
        if (navigator.vibrate) { try { navigator.vibrate(12); } catch (error) { /* ignored */ } }
        if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
    }

    function updateDrag() {
        if (!drag) return;
        const { row, rows, rects, index, gap } = drag;
        const dy = pageY(drag.lastClientY) - drag.startY;
        // Keep the dragged row inside the list's vertical range.
        const minDy = rects[0].top - rects[index].top;
        const maxDy = rects[rows.length - 1].top + rects[rows.length - 1].height - rects[index].top - rects[index].height;
        const clamped = Math.max(minDy, Math.min(maxDy, dy));
        row.style.transform = `translateY(${clamped}px)`;
        const center = rects[index].top + rects[index].height / 2 + clamped;
        let target = 0;
        rects.forEach((rect, i) => { if (i !== index && rect.top + rect.height / 2 < center) target += 1; });
        drag.target = target;
        const shift = rects[index].height + gap;
        rows.forEach((item, i) => {
            if (i === index) return;
            let offset = 0;
            if (target > index && i > index && i <= target) offset = -shift;
            else if (target < index && i >= target && i < index) offset = shift;
            item.style.transform = offset ? `translateY(${offset}px)` : "";
        });
    }

    function autoScroll() {
        scrollFrame = 0;
        if (!drag) return;
        const edge = 70;
        const y = drag.lastClientY;
        let speed = 0;
        if (y < edge) speed = -Math.ceil((edge - Math.max(y, 0)) / 5);
        else if (y > window.innerHeight - edge) speed = Math.ceil((Math.min(y, window.innerHeight) - (window.innerHeight - edge)) / 5);
        if (speed) {
            window.scrollBy(0, speed);
            updateDrag();
        }
        scrollFrame = requestAnimationFrame(autoScroll);
    }

    function cleanup() {
        if (scrollFrame) cancelAnimationFrame(scrollFrame);
        scrollFrame = 0;
        document.removeEventListener("pointermove", onMove);
        document.removeEventListener("pointerup", onUp);
        document.removeEventListener("pointercancel", onCancel);
        document.removeEventListener("keydown", onKey, true);
        editor.classList.remove("is-reordering");
        editor.querySelectorAll(".custom-field-row").forEach((item) => {
            item.classList.remove("is-dragging", "is-shifting", "is-settling");
            item.style.transform = "";
        });
        drag = null;
    }

    function onMove(event) {
        if (!drag || event.pointerId !== drag.pointerId) return;
        event.preventDefault();
        drag.lastClientY = event.clientY;
        updateDrag();
        if (!scrollFrame) scrollFrame = requestAnimationFrame(autoScroll);
    }

    function onUp(event) {
        if (!drag || event.pointerId !== drag.pointerId) return;
        const { row, rows, rects, index, target, gap } = drag;
        const key = row.dataset.fieldKey;
        if (scrollFrame) { cancelAnimationFrame(scrollFrame); scrollFrame = 0; }
        // Settle the dragged row into its slot, then commit the new order.
        let finalOffset = 0;
        if (target > index) for (let i = index + 1; i <= target; i += 1) finalOffset += rects[i].height + gap;
        else if (target < index) for (let i = target; i < index; i += 1) finalOffset -= rects[i].height + gap;
        row.classList.add("is-settling");
        row.style.transform = `translateY(${finalOffset}px)`;
        const moved = target !== index;
        document.removeEventListener("pointermove", onMove);
        document.removeEventListener("pointerup", onUp);
        document.removeEventListener("pointercancel", onCancel);
        document.removeEventListener("keydown", onKey, true);
        setTimeout(() => {
            cleanup();
            if (moved && moveCustomField(key, target)) announce("Field order changed. Click Save Settings to apply it to every form.");
        }, 160);
        void rows;
    }

    function onCancel(event) {
        if (drag && event.pointerId === drag.pointerId) cleanup();
    }

    function onKey(event) {
        if (event.key === "Escape" && drag) { event.preventDefault(); cleanup(); }
    }

    editor.addEventListener("pointerdown", (event) => {
        if (drag) return;
        if (event.pointerType === "mouse" && event.button !== 0) return;
        // Dragging starts only from the grip handle (the dots).
        const handle = event.target.closest("[data-drag-handle]");
        const row = handle?.closest(".custom-field-row");
        if (!row || !editor.contains(row) || rowsOf().length < 2) return;
        document.addEventListener("pointermove", onMove);
        document.addEventListener("pointerup", onUp);
        document.addEventListener("pointercancel", onCancel);
        document.addEventListener("keydown", onKey, true);
        event.preventDefault();
        startDrag(row, event.pointerId, event.clientY);
    });

    // While a drag is active, stop touch scrolling and the long-press menu.
    document.addEventListener("touchmove", (event) => { if (drag && event.cancelable) event.preventDefault(); }, { passive: false });
    editor.addEventListener("contextmenu", (event) => { if (drag) event.preventDefault(); });
    editor.addEventListener("selectstart", (event) => { if (drag) event.preventDefault(); });

    // Keyboard: Arrow Up / Down on a focused grip handle moves the field.
    editor.addEventListener("keydown", (event) => {
        const handle = event.target.closest("[data-drag-handle]");
        if (!handle || (event.key !== "ArrowUp" && event.key !== "ArrowDown")) return;
        event.preventDefault();
        const key = handle.closest(".custom-field-row").dataset.fieldKey;
        const index = customFieldsState.findIndex((field) => field.key === key);
        if (moveCustomField(key, index + (event.key === "ArrowUp" ? -1 : 1))) {
            const again = Array.from(editor.querySelectorAll(".custom-field-row")).find((item) => item.dataset.fieldKey === key);
            if (again) again.querySelector("[data-drag-handle]").focus();
            announce("Field order changed. Click Save Settings to apply it to every form.");
        }
    });
}

// Create / edit popup. `existingKey` is null when creating a new field.
function openCustomFieldModal(existingKey, onSaved) {
    const existing = existingKey ? customFieldsState.find((field) => field.key === existingKey) : null;
    if (existingKey && !existing) return;
    const field = existing || {};
    const previouslyFocused = document.activeElement;
    const overlay = document.createElement("div");
    overlay.className = "auth-overlay cf-overlay";
    overlay.innerHTML = `<section class="auth-card cf-card" role="dialog" aria-modal="true" aria-labelledby="cfTitle" tabindex="-1">
        <h2 id="cfTitle"></h2><p id="cfIntro"></p>
        <form id="cfForm" class="auth-form" novalidate>
            <div class="form-grid field-editor-grid">
                <label class="field">Field Label<input data-prop="label" maxlength="80" placeholder="e.g. Company" autocomplete="off" required></label>
                <label class="field">Input Type<select data-prop="type"><option value="text">Text</option><option value="number">Number</option><option value="tel">Phone</option><option value="select">Dropdown</option><option value="date">Date</option><option value="email">Email</option><option value="url">Website URL</option><option value="checkbox">Checkbox</option></select></label>
                <fieldset class="field line-mode" data-line-mode><legend>Text Lines</legend><div class="line-mode__options">
                    <label><input type="radio" name="cfLines" value="text" checked>Single Line</label>
                    <label><input type="radio" name="cfLines" value="textarea">Multiple Lines</label>
                </div></fieldset>
                <fieldset class="field line-mode"><legend>Layout Width</legend><div class="line-mode__options">
                    <label><input type="radio" name="cfWidth" value="full" checked>Full</label>
                    <label><input type="radio" name="cfWidth" value="half">Half</label>
                    <label><input type="radio" name="cfWidth" value="third">One-Third</label>
                </div></fieldset>
                <label class="field custom-options">Dropdown Options<input data-prop="options" placeholder="Speaker, Sponsor, Visitor"><small>Separate options with commas.</small></label>
                <label class="field" data-checkbox-only>Text When Value Is True<input data-prop="true_text" maxlength="100" placeholder="e.g. Yes" autocomplete="off"><small>Shown when the box is ticked.</small></label>
                <label class="field" data-checkbox-only>Text When Value Is False<input data-prop="false_text" maxlength="100" placeholder="e.g. No" autocomplete="off"><small>Shown when the box is not ticked.</small></label>
                <p class="field checkbox-length-note" data-checkbox-only data-checkbox-lengths aria-live="polite"></p>
            </div>
            <details class="field-advanced"><summary>More options</summary><div class="form-grid field-editor-grid">
                <label class="field" data-checkbox-hidden>Placeholder<input data-prop="placeholder" maxlength="160" placeholder="e.g. Enter company name"></label>
                <label class="field" data-date-hidden data-select-hidden data-checkbox-hidden>Help Text<input data-prop="help_text" maxlength="250" placeholder="Shown below the field"></label>
                <label class="field" data-phone-hidden data-date-hidden data-select-hidden data-checkbox-hidden>Minimum Length<input data-prop="min_length" type="number" min="0" max="500"></label>
                <label class="field" data-phone-hidden data-date-hidden data-select-hidden data-checkbox-hidden>Maximum Length<input data-prop="max_length" type="number" min="1" max="5000"></label>
                <label class="field" data-number-only>Minimum Value<input data-prop="min" type="number" step="any" placeholder="No minimum"></label>
                <label class="field" data-number-only>Maximum Value<input data-prop="max" type="number" step="any" placeholder="No maximum"></label>
                <label class="field pattern-field" data-phone-hidden data-select-hidden data-email-hidden data-checkbox-hidden><span data-pattern-label>Custom Validation Pattern</span><input data-prop="pattern" maxlength="200" placeholder="e.g. [A-Z0-9]+"><small data-pattern-hint>Regular expression; leave blank for no custom pattern.</small></label>
                <div class="pattern-presets" data-phone-hidden data-select-hidden data-email-hidden data-checkbox-hidden role="group" aria-labelledby="cfPresetTitle">
                    <div class="pattern-presets__head"><span class="pattern-presets__title" id="cfPresetTitle" data-preset-title>Quick Select Patterns</span><button type="button" class="btn btn--sm" data-pattern-clear aria-label="Clear the validation pattern">Clear</button></div>
                    <div class="pattern-presets__grid" data-pattern-presets></div>
                </div>
            </div></details>
            <div class="field-rule-toggles">
                <label class="check-row" data-checkbox-hidden><input data-prop="required" type="checkbox"><span><strong>Required</strong><small>Must be filled.</small></span></label>
                <label class="check-row"><input data-prop="unique" type="checkbox"><span><strong>Unique / No Duplicates</strong><small>Reject an already registered value.</small></span></label>
                <label class="check-row"><input data-prop="search" type="checkbox"><span><strong>Use for Search</strong><small>Must also be unique. Only one field is used.</small></span></label>
            </div>
            <div class="inline-message cf-error" data-cf-error aria-live="polite" role="alert"></div>
            <div class="page-actions cf-actions"><button type="button" class="btn" data-cf-cancel>Cancel</button><button type="submit" class="btn btn--primary" data-cf-save>Save</button></div>
        </form></section>`;
    const $ = (prop) => overlay.querySelector(`[data-prop="${prop}"]`);
    overlay.querySelector("#cfTitle").textContent = existing ? "Edit Registration Field" : "Add Registration Field";
    overlay.querySelector("#cfIntro").textContent = existing
        ? "Update this field. Existing registrations keep their saved answers."
        : "Create a field participants will fill in when they register.";
    $("label").value = field.label || "";
    // "textarea" is stored as its own type; the popup shows it as Text + Multiple lines.
    $("type").value = field.type === "textarea" ? "text" : field.type || "text";
    overlay.querySelector(`[name="cfLines"][value="${field.type === "textarea" ? "textarea" : "text"}"]`).checked = true;
    const width = ["half", "third"].includes(field.width) ? field.width : "full";
    overlay.querySelector(`[name="cfWidth"][value="${width}"]`).checked = true;
    $("options").value = (field.options || []).join(", ");
    $("placeholder").value = field.placeholder || "";
    $("help_text").value = field.help_text || "";
    $("true_text").value = field.true_text || CHECKBOX_DEFAULT_TRUE_TEXT;
    $("false_text").value = field.false_text || CHECKBOX_DEFAULT_FALSE_TEXT;
    $("min_length").value = Number(field.min_length || 0);
    $("max_length").value = Number(field.max_length || 250);
    $("min").value = field.min ?? "";
    $("max").value = field.max ?? "";
    $("pattern").value = field.pattern || "";
    $("required").checked = Boolean(field.required);
    $("unique").checked = Boolean(field.unique);
    $("search").checked = Boolean(field.search);

    const errorNode = overlay.querySelector("[data-cf-error]");
    const saveButton = overlay.querySelector("[data-cf-save]");
    const cancelButton = overlay.querySelector("[data-cf-cancel]");
    const showError = (text) => { errorNode.textContent = text || ""; errorNode.className = `inline-message cf-error${text ? " error" : ""}`; };
    let wasPhone = false;
    let wasDate = false;
    let wasSelect = false;
    let wasCheckbox = false;
    // Checkbox fields: the length limits follow the shorter and longer of the true / false texts.
    const checkboxLengths = () => {
        const lengths = [$("true_text").value.trim(), $("false_text").value.trim()].map((text) => [...text].length);
        return { min: Math.min(...lengths), max: Math.max(...lengths) };
    };
    const syncCheckboxLengths = () => {
        const { min, max } = checkboxLengths();
        $("min_length").value = min;
        $("max_length").value = max;
        overlay.querySelector("[data-checkbox-lengths]").textContent = `Length limits are set automatically from these two texts: minimum ${min}, maximum ${max} characters.`;
    };
    // Date fields store min/max length equal to the chosen format's length (hidden inputs).
    const syncDateLengths = () => {
        const length = dateFormatLength($("pattern").value.trim());
        $("min_length").value = length;
        $("max_length").value = length;
    };
    const syncType = () => {
        const type = $("type").value;
        const isPhone = type === "tel";
        const isDate = type === "date";
        const isSelect = type === "select";
        const isEmail = type === "email";
        const isCheckbox = type === "checkbox";
        overlay.querySelector("[data-line-mode]").hidden = type !== "text";
        overlay.querySelectorAll("[data-checkbox-only]").forEach((node) => { node.hidden = !isCheckbox; });
        // A checkbox has nothing left to configure under "More options".
        overlay.querySelector(".field-advanced").hidden = isCheckbox;
        overlay.querySelector(".custom-options").hidden = type !== "select";
        overlay.querySelectorAll("[data-number-only]").forEach((node) => { node.hidden = type !== "number"; });
        // Phone hides length / pattern (fixed 10 digits). Date hides length and help text.
        // Dropdown hides help text, length and pattern (length comes from its options).
        overlay.querySelectorAll("[data-phone-hidden], [data-date-hidden], [data-select-hidden], [data-email-hidden], [data-checkbox-hidden]").forEach((node) => {
            node.hidden = (isPhone && node.hasAttribute("data-phone-hidden")) || (isDate && node.hasAttribute("data-date-hidden")) || (isSelect && node.hasAttribute("data-select-hidden")) || (isEmail && node.hasAttribute("data-email-hidden")) || (isCheckbox && node.hasAttribute("data-checkbox-hidden"));
        });
        // The pattern box is a date-format picker for Date fields.
        overlay.querySelector("[data-pattern-label]").textContent = isDate ? "Date Format" : "Custom Validation Pattern";
        overlay.querySelector("[data-pattern-hint]").textContent = isDate ? "Pick a format below. Default: DD-Month Name-YYYY." : "Regular expression; leave blank for no custom pattern.";
        overlay.querySelector("[data-preset-title]").textContent = isDate ? "Quick Select Date Formats" : "Quick Select Patterns";
        $("pattern").readOnly = isDate;
        // The Placeholder box starts with the type's default text and hints it as "e.g. <default>".
        const defaultPlaceholder = DEFAULT_PLACEHOLDERS[type] || "";
        $("placeholder").placeholder = defaultPlaceholder ? `e.g. ${defaultPlaceholder}` : "";
        const currentPlaceholder = $("placeholder").value.trim();
        if (!currentPlaceholder || Object.values(DEFAULT_PLACEHOLDERS).includes(currentPlaceholder)) $("placeholder").value = defaultPlaceholder;
        $("pattern").placeholder = isDate ? "e.g. DD/MM/YYYY" : "e.g. [A-Z0-9]+";
        if (isPhone) {
            $("min_length").value = PHONE_FIELD_RULES.min_length;
            $("max_length").value = PHONE_FIELD_RULES.max_length;
            $("pattern").value = PHONE_FIELD_RULES.pattern;
        } else if (isDate) {
            // A regex is not a date format: keep the pattern only if it is a listed format.
            if (!DATE_FORMAT_VALUES.includes($("pattern").value)) $("pattern").value = DATE_DEFAULT_FORMAT;
            syncDateLengths();
        } else if (isCheckbox) {
            // Checkbox: no placeholder, help text or pattern; lengths come from the two texts.
            $("pattern").value = "";
            $("placeholder").value = "";
            $("help_text").value = "";
            $("required").checked = false; // Required is hidden for a checkbox: it is always false (unticked) by default
            syncCheckboxLengths();
        } else if (isSelect || isEmail) {
            // Email always uses the built-in email check.
            $("pattern").value = "";
        } else if (wasPhone || wasDate || wasSelect || wasCheckbox) {
            // Leaving Phone / Date / Dropdown: go back to the normal defaults.
            $("min_length").value = 0;
            $("max_length").value = 250;
            $("pattern").value = "";
        }
        wasPhone = isPhone;
        wasDate = isDate;
        wasSelect = isSelect;
        wasCheckbox = isCheckbox;
    };
    $("type").addEventListener("change", () => { if ($("type").value === "select" || $("type").value === "checkbox") $("placeholder").value = ""; syncType(); buildPresetButtons(); syncPresetState(); showError(""); });
    $("true_text").addEventListener("input", () => { if ($("type").value === "checkbox") syncCheckboxLengths(); });
    $("false_text").addEventListener("input", () => { if ($("type").value === "checkbox") syncCheckboxLengths(); });
    $("search").addEventListener("change", () => { if ($("search").checked) $("unique").checked = true; });
    $("unique").addEventListener("change", () => { if (!$("unique").checked) $("search").checked = false; });
    overlay.addEventListener("input", () => showError(""));
    syncType();

    // Quick Select Patterns: buttons only write to the normal pattern input (typing still works).
    const patternInput = $("pattern");
    const presetGrid = overlay.querySelector("[data-pattern-presets]");
    let presetButtons = [];
    function buildPresetButtons() {
        const isDate = $("type").value === "date";
        const list = isDate ? DATE_FORMAT_PRESETS : PATTERN_PRESETS;
        presetGrid.replaceChildren();
        presetButtons = list.map((preset) => {
            const button = document.createElement("button");
            button.type = "button";
            button.className = "pattern-chip";
            button.textContent = preset.label;
            button.title = `${preset.hint}: ${preset.pattern}`;
            button.setAttribute("aria-label", `${preset.label} — ${preset.hint}`);
            button.setAttribute("aria-pressed", "false");
            button.addEventListener("click", () => {
                patternInput.value = preset.pattern;
                if ($("type").value === "date") syncDateLengths();
                syncPresetState();
                showError("");
            });
            presetGrid.append(button);
            return { preset, button };
        });
    }
    // Highlight a button only while the input equals its pattern exactly.
    function syncPresetState() {
        const current = patternInput.value.trim();
        presetButtons.forEach(({ preset, button }) => button.setAttribute("aria-pressed", String(preset.pattern === current)));
    }
    patternInput.addEventListener("input", syncPresetState);
    overlay.querySelector("[data-pattern-clear]").addEventListener("click", () => {
        patternInput.value = $("type").value === "date" ? DATE_DEFAULT_FORMAT : "";
        if ($("type").value === "date") syncDateLengths();
        syncPresetState();
        showError("");
        if (!patternInput.readOnly) patternInput.focus();
    });
    buildPresetButtons();
    syncPresetState();

    const close = () => {
        overlay.remove();
        if (previouslyFocused && typeof previouslyFocused.focus === "function" && document.contains(previouslyFocused)) previouslyFocused.focus();
    };
    const readState = () => JSON.stringify(Array.from(overlay.querySelectorAll("input, select, textarea"), (input) => ["checkbox", "radio"].includes(input.type) ? input.checked : input.value));
    let snapshot = null;
    let askingToSave = false;
    let skipConfirm = false;
    const isDirty = () => overlay.isConnected && snapshot !== null && readState() !== snapshot;
    const warnBeforeLeave = (event) => { if (isDirty()) { event.preventDefault(); event.returnValue = ""; } };
    window.addEventListener("beforeunload", warnBeforeLeave);
    const requestClose = async () => {
        if (askingToSave || saveButton.disabled) return;
        if (!isDirty()) { close(); return; }
        askingToSave = true;
        const choice = await showConfirmDialog({ title: "Save Changes?", message: "You have unsaved changes to this field.", confirmLabel: "Save Changes", cancelLabel: "Keep Editing", extraLabel: "Discard" });
        askingToSave = false;
        if (choice === "extra") close();
        else if (choice === true) {
            skipConfirm = true; // the person already chose to save
            overlay.querySelector("#cfForm").requestSubmit();
            skipConfirm = false;
        }
    };
    cancelButton.addEventListener("click", requestClose);
    overlay.addEventListener("keydown", (event) => { if (event.key === "Escape") { event.preventDefault(); requestClose(); } });

    // Reads the form into a field object and returns { error } or { value }.
    const readForm = () => {
        const label = $("label").value.trim();
        const selected = $("type").value;
        const type = selected === "text" ? overlay.querySelector('[name="cfLines"]:checked').value : selected;
        const options = $("options").value.split(",").map((item) => item.trim()).filter(Boolean);
        const isPhone = type === "tel";
        const isDate = type === "date";
        const isSelect = type === "select";
        const isCheckbox = type === "checkbox";
        const trueText = $("true_text").value.trim();
        const falseText = $("false_text").value.trim();
        const datePattern = $("pattern").value.trim();
        // Dropdown length limits are the shortest and longest option.
        const optionLengths = options.map((item) => [...item].length);
        const minLength = isCheckbox ? checkboxLengths().min : isPhone ? PHONE_FIELD_RULES.min_length : (isDate ? dateFormatLength(datePattern) : (isSelect && options.length ? Math.min(...optionLengths) : Number($("min_length").value || 0)));
        const maxLength = isCheckbox ? checkboxLengths().max : isPhone ? PHONE_FIELD_RULES.max_length : (isDate ? dateFormatLength(datePattern) : (isSelect && options.length ? Math.max(...optionLengths) : Number($("max_length").value || 250)));
        const minValue = $("min").value.trim();
        const maxValue = $("max").value.trim();
        const pattern = isPhone ? PHONE_FIELD_RULES.pattern : (isDate ? ($("pattern").value.trim() || DATE_DEFAULT_FORMAT) : (isSelect || isCheckbox || type === "email" ? "" : $("pattern").value.trim()));
        if (!label) return { error: "Enter a field label." };
        if (isDuplicateCustomLabel(label, customFieldsState, existing ? existing.key : null)) return { error: "A registration field with this label already exists." };
        if (isCheckbox && !trueText) return { error: "Enter the text to show when the value is true." };
        if (isCheckbox && !falseText) return { error: "Enter the text to show when the value is false." };
        if (isCheckbox && trueText.toLowerCase() === falseText.toLowerCase()) return { error: "The true and false texts must be different." };
        if (type === "select" && !options.length) return { error: "Add at least one dropdown option." };
        if (type === "select" && new Set(options.map((item) => item.toLowerCase())).size !== options.length) return { error: "Dropdown options must be different from each other." };
        if (!Number.isFinite(minLength) || !Number.isFinite(maxLength) || minLength < 0 || minLength > 500 || maxLength < 1 || maxLength > 5000) return { error: "Length limits must be between 0–500 (minimum) and 1–5000 (maximum)." };
        if (minLength > maxLength) return { error: "Minimum length cannot be larger than maximum length." };
        if (type === "number" && minValue !== "" && maxValue !== "" && Number(minValue) > Number(maxValue)) return { error: "Minimum value cannot be larger than maximum value." };
        if (isDate) { if (pattern && !DATE_FORMAT_VALUES.includes(pattern)) return { error: "Choose one of the listed date formats." }; }
        else if (pattern) { try { new RegExp(pattern); } catch (error) { return { error: "The custom validation pattern is not a valid regular expression." }; } }
        const unique = $("unique").checked || $("search").checked;
        const value = {
            label, key: existing ? existing.key : "", type,
            options: type === "select" ? options : [],
            required: isCheckbox ? false : $("required").checked, unique, search: $("search").checked,
            placeholder: isCheckbox ? "" : ($("placeholder").value.trim() || DEFAULT_PLACEHOLDERS[type] || ""), help_text: isDate || isSelect || isCheckbox ? "" : $("help_text").value.trim(),
            true_text: isCheckbox ? trueText : "", false_text: isCheckbox ? falseText : "",
            min_length: minLength, max_length: maxLength,
            min: type === "number" && minValue !== "" ? minValue : null,
            max: type === "number" && maxValue !== "" ? maxValue : null,
            pattern, width: overlay.querySelector('[name="cfWidth"]:checked').value
        };
        return { value };
    };

    snapshot = readState();

    overlay.querySelector("#cfForm").addEventListener("submit", async (event) => {
        event.preventDefault();
        if (saveButton.disabled) return;
        if (!existing && customFieldsState.length >= CUSTOM_FIELD_MAX) { showError(`You can add up to ${CUSTOM_FIELD_MAX} custom fields.`); return; }
        const { error, value } = readForm();
        if (error) { showError(error); return; }
        // Tell the user when this edit removes the last unique field.
        const losesUnique = Boolean(existing && existing.unique && !value.unique
            && !customFieldsState.some((item) => item.key !== existing.key && item.unique));
        const searchNote = losesUnique ? " No field will be unique, so the dashboard will search by Name." : "";

        const confirmed = skipConfirm || await showConfirmDialog({
            title: existing ? "Save Changes to This Field?" : "Save This Custom Field?",
            message: existing
                ? `Do you really want to save your changes to “${value.label}”? The change applies after you click Save Settings.${searchNote}`
                : `Do you really want to add “${value.label}” to the registration form? It will be available to participants after you click Save Settings.`,
            confirmLabel: "Confirm"
        });
        if (!confirmed) return; // nothing changes; the popup stays open
        try {
            stageCustomFields((list) => {
                if (isDuplicateCustomLabel(value.label, list, existing ? existing.key : null)) throw new Error("A registration field with this label already exists.");
                if (value.search) list.forEach((item) => { item.search = false; });
                if (existing) {
                    const index = list.findIndex((item) => item.key === existing.key);
                    if (index === -1) throw new Error("This field no longer exists. Reload the page and try again.");
                    list[index] = { ...value, key: existing.key };
                } else {
                    if (list.length >= CUSTOM_FIELD_MAX) throw new Error(`You can add up to ${CUSTOM_FIELD_MAX} custom fields.`);
                    list.push({ ...value, key: buildCustomFieldKey(value.label, list.map((item) => item.key)) });
                }
                return list;
            });
            close();
            if (typeof onSaved === "function") onSaved(`“${value.label}” ${existing ? "updated" : "added"}. Click Save Settings to apply.`);
        } catch (saveError) {
            showError(saveError.message || "Could not update the field.");
        }
    });

    document.body.appendChild(overlay);
    overlay.querySelector(".cf-card").focus();
    $("label").focus();
}

async function removeCustomField(key, onDone, onError) {
    const field = customFieldsState.find((item) => item.key === key);
    if (!field) return;
    const isOnlyUnique = field.unique && !customFieldsState.some((item) => item.key !== key && item.unique);
    const confirmed = await showConfirmDialog(isOnlyUnique ? {
        title: "Delete Unique Field?",
        message: `“${field.label}” is the only unique field. If you delete this field, the Name will be used to search in the dashboard, or you can mark another field as unique later.`,
        confirmLabel: "OK Delete",
        cancelLabel: "Make Other Field Unique",
        confirmFirst: true,
        danger: true
    } : {
        title: "Remove This Field?",
        message: `Do you really want to remove “${field.label}”? After you click Save Settings, it will no longer appear on the registration form. Answers already collected are not deleted.`,
        confirmLabel: "Remove",
        danger: true
    });
    if (!confirmed) return;
    try {
        stageCustomFields((list) => {
            if (!list.some((item) => item.key === key)) throw new Error("This field was already removed. Reload the page.");
            return list.filter((item) => item.key !== key);
        });
        onDone(`“${field.label}” removed. Click Save Settings to apply.`);
    } catch (error) { onError(error.message || "Could not remove the field."); }
}

let settingsInitialSnapshot = "";
let settingsIsDirty = false;
function settingsSnapshot(form, editor) {
    const payload = {};
    ["event_name", "organization_name", "event_date", "event_location", "event_description", "brand_color", "theme"].forEach((key) => payload[key] = form.elements.namedItem(key).value);
    ["registration_open", "scanner_sound", "scanner_vibration", "scanner_guest_popup", "protect_register", "protect_scanner", "protect_dashboard"].forEach((key) => payload[key] = form.elements.namedItem(key).checked);
    payload.scan_entry_open = form.elements.namedItem("scan_entry_open").value !== "false";
    payload.custom_fields = cloneFields(customFieldsState);
    return payload;
}

// Comparable form of a snapshot: key order and "5" vs 5 limits are not real changes.
function settingsFingerprint(snapshot) {
    return JSON.stringify(snapshot, (key, value) => {
        if ((key === "min" || key === "max") && value !== null && value !== "") return Number(value);
        if (value && typeof value === "object" && !Array.isArray(value)) {
            return Object.fromEntries(Object.keys(value).sort().map((name) => [name, value[name]]));
        }
        return value;
    });
}

// Asked when there are unsaved changes. Resolves "save", "discard" or "" (stay).
function showUnsavedDialog(leaving) {
    return new Promise((resolve) => {
        const previouslyFocused = document.activeElement;
        const overlay = document.createElement("div");
        overlay.className = "auth-overlay cf-overlay cf-overlay--confirm";
        overlay.innerHTML = `<section class="auth-card cf-card cf-card--confirm" role="alertdialog" aria-modal="true" aria-labelledby="cfUnsavedTitle" aria-describedby="cfUnsavedText">
            <h2 id="cfUnsavedTitle">Save Your Changes?</h2><p id="cfUnsavedText">You have unsaved changes. They are not applied until you save them.</p>
            <div class="page-actions cf-actions cf-actions--stack">
                <button type="button" class="btn btn--primary" data-choice="save">${leaving ? "Save and Leave" : "Save Settings"}</button>
                <button type="button" class="btn btn--danger" data-choice="discard">${leaving ? "Discard and Leave" : "Discard Changes"}</button>
                <button type="button" class="btn" data-choice="">${leaving ? "Stay on This Page" : "Keep Editing"}</button>
            </div>
        </section>`;
        const finish = (result) => {
            overlay.remove();
            if (previouslyFocused && document.contains(previouslyFocused)) previouslyFocused.focus();
            resolve(result);
        };
        overlay.querySelectorAll("[data-choice]").forEach((button) => button.addEventListener("click", () => finish(button.dataset.choice)));
        overlay.addEventListener("keydown", (event) => {
            if (event.key === "Escape") { event.preventDefault(); finish(""); }
        });
        document.body.appendChild(overlay);
        overlay.querySelector('[data-choice=""]').focus();
    });
}

function markSettingsDirty() {
    const form = document.getElementById("settingsForm");
    const editor = document.getElementById("customFieldsEditor");
    if (!form || !editor) return;
    settingsIsDirty = settingsFingerprint(settingsSnapshot(form, editor)) !== settingsInitialSnapshot;
    const label = document.getElementById("settingsDirtyLabel");
    const title = document.getElementById("saveBarTitle");
    const hint = document.getElementById("saveBarHint");
    const discard = document.getElementById("discardSettingsButton");
    document.querySelector(".settings-status")?.classList.toggle("is-dirty", settingsIsDirty);
    if (label) label.textContent = settingsIsDirty ? "Unsaved changes" : "All changes saved";
    if (title) title.textContent = settingsIsDirty ? "You Have Unsaved Changes" : "Settings Are Up to Date";
    if (hint) hint.textContent = settingsIsDirty ? "Save to apply these changes across the app." : "Your latest settings are saved.";
    if (discard) discard.disabled = !settingsIsDirty;
}

function updateCustomFieldCount() {
    const count = customFieldsState.length;
    const target = document.getElementById("customFieldCount");
    if (target) target.textContent = `${count} ${count === 1 ? "field" : "fields"}`;
}

function updateSettingsPreview() {
    const form = document.getElementById("settingsForm");
    const editor = document.getElementById("customFieldsEditor");
    if (!form || !editor) return;
    const value = (key) => form.elements.namedItem(key).value.trim();
    const eventName = value("event_name") || "Your Event Name";
    const date = formatDateValue(value("event_date"), DATE_DEFAULT_FORMAT);
    const location = value("event_location");
    const color = value("brand_color") || "#0b6fb8";
    const colorValue = document.getElementById("brandColorValue");
    if (colorValue) colorValue.textContent = color.toUpperCase();
    const meta = document.getElementById("summaryEventMeta");
    if (meta) meta.textContent = [date, location].filter(Boolean).join(", ") || "Set a date and location to show them here.";
    const summaryName = document.getElementById("summaryEventName");
    if (summaryName) summaryName.textContent = eventName;
    const reg = document.getElementById("summaryRegistration");
    if (reg) { reg.textContent = form.elements.namedItem("registration_open").checked ? "Open" : "Closed"; reg.classList.toggle("is-closed", !form.elements.namedItem("registration_open").checked); }
    const fields = document.getElementById("summaryFields");
    if (fields) fields.textContent = customFieldsState.length;
    const scanEntry = document.getElementById("summaryScanEntry");
    if (scanEntry) { const scanOn = form.elements.namedItem("scan_entry_open").value !== "false"; scanEntry.textContent = scanOn ? "On" : "Off"; scanEntry.classList.toggle("is-closed", !scanOn); }
    const sound = document.getElementById("summarySound");
    if (sound) sound.textContent = form.elements.namedItem("scanner_sound").checked ? "On" : "Off";
    const vibration = document.getElementById("summaryVibration");
    if (vibration) vibration.textContent = form.elements.namedItem("scanner_vibration").checked ? "On" : "Off";
    const guestPopup = document.getElementById("summaryGuestPopup");
    if (guestPopup) guestPopup.textContent = form.elements.namedItem("scanner_guest_popup").checked ? "On" : "Off";
}

function populateSettingsForm(form, editor, config) {
    Object.entries(config).forEach(([key, value]) => {
        const control = form.elements.namedItem(key);
        if (!control) return;
        if (control.type === "checkbox") control.checked = Boolean(value);
        else control.value = value ?? "";
    });
    customFieldsState = cloneFields(config.custom_fields);
    renderCustomFieldList();
    updateSettingsPreview();
    settingsInitialSnapshot = settingsFingerprint(settingsSnapshot(form, editor));
    settingsIsDirty = false;
    markSettingsDirty();
}

function initSettingsAccordion() {
    const sections = [...document.querySelectorAll("#settingsForm > .settings-section")];
    if (!sections.length) return;
    sections.forEach((section) => {
        const heading = section.querySelector(":scope > .section-heading");
        if (!heading) return;
        const body = [...section.children].filter(node => node !== heading);
        const toggle = document.createElement("button");
        toggle.type = "button"; toggle.className = "settings-accordion-trigger";
        toggle.setAttribute("aria-expanded", "false"); // every section starts closed
        toggle.setAttribute("aria-label", `Toggle ${heading.querySelector("h2")?.textContent || "section"}`);
        toggle.innerHTML = '<span class="accordion-chevron" aria-hidden="true"></span>';
        heading.append(toggle); heading.classList.add("accordion-heading");
        body.forEach(node => node.classList.add("settings-accordion-content"));
        section.classList.add("is-collapsed");
        heading.addEventListener("click", (event) => { if (!event.target.closest("button")) toggle.click(); });
        toggle.addEventListener("click", () => {
            const shouldOpen = section.classList.contains("is-collapsed");
            sections.forEach(other => { other.classList.add("is-collapsed"); other.querySelector(".settings-accordion-trigger")?.setAttribute("aria-expanded", "false"); });
            if (shouldOpen) {
                section.classList.remove("is-collapsed"); toggle.setAttribute("aria-expanded", "true");
                if (window.matchMedia("(max-width: 720px)").matches) section.scrollIntoView({ block: "start" });
            }
        });
    });
}

// Resolves to the typed password, or "" when cancelled. Export asks twice and warns.
function showBackupPasswordDialog(isExport) {
    return new Promise((resolve) => {
        document.activeElement?.blur();
        const overlay = document.createElement("div");
        overlay.className = "auth-overlay cf-overlay cf-overlay--confirm";
        const field = (name, label) => `<label class="field">${label}<input name="${name}" type="password" maxlength="128" autocomplete="${isExport ? "new-password" : "off"}" required></label>`;
        overlay.innerHTML = `<form class="auth-card cf-card cf-card--confirm backup-card" role="dialog" aria-modal="true" aria-labelledby="backupTitle">
            <h2 id="backupTitle">${isExport ? "Encrypt Backup" : "Unlock Backup"}</h2>
            <p>${isExport ? "Set an encryption password of at least 8 characters." : "Enter the password used to encrypt this backup."}</p>
            ${isExport ? '<p class="backup-warning" role="alert"><strong>Warning:</strong> if you lose this password, there is no way to recover the backup.</p>' : ""}
            ${field("password", "Password")}${isExport ? field("repeat", "Confirm Password") : ""}
            <p class="backup-warning" data-error aria-live="polite"></p>
            <div class="page-actions cf-actions cf-actions--stack">
                <button type="submit" class="btn btn--primary">${isExport ? "Encrypt and Export" : "Continue"}</button>
                <button type="button" class="btn" data-cancel>Cancel</button>
            </div>
        </form>`;
        const form = overlay.querySelector("form");
        const finish = (result) => { overlay.remove(); resolve(result); };
        form.addEventListener("submit", (event) => {
            event.preventDefault();
            const password = form.elements.password.value;
            const error = !isExport ? "" : password.length < 8 ? "Use at least 8 characters."
                : password !== form.elements.repeat.value ? "The passwords do not match." : "";
            if (error) overlay.querySelector("[data-error]").textContent = error;
            else finish(password);
        });
        overlay.querySelector("[data-cancel]").addEventListener("click", () => finish(""));
        overlay.addEventListener("keydown", (event) => { if (event.key === "Escape") finish(""); });
        document.body.appendChild(overlay);
        form.elements.password.focus();
    });
}

function initBackupControls(message) {
    const importJsonButton = document.getElementById("importJsonButton");
    const importJsonInput = document.getElementById("importJsonInput");

    importJsonButton?.addEventListener("click", () => importJsonInput.click());

    // The file picker must not mark the settings form as changed.
    importJsonInput?.addEventListener("input", (event) => event.stopPropagation());
    importJsonInput?.addEventListener("change", async (event) => {
        event.stopPropagation();
        const file = importJsonInput.files?.[0];
        if (!file) return;
        importJsonInput.value = "";

        if (!/\.(enc|json)$/i.test(file.name)) {
            notify(message, "Please select an .enc or .json backup file.", "warning");
            return;
        }

        const mode = await showImportChoiceDialog(file.name);
        if (!mode) {
            setMessage(message, "JSON import cancelled. No data was changed.");
            showToast("info", "JSON import cancelled. No data was changed.");
            return;
        }
        if (mode === "replace" && !(await showConfirmDialog({
            title: "Replace All Data?",
            message: "This will permanently replace all current entry records and restore app settings from this JSON backup. Continue?",
            confirmLabel: "Replace",
            danger: true
        }))) {
            setMessage(message, "JSON replacement cancelled. No data was changed.");
            showToast("info", "JSON replacement cancelled. No data was changed.");
            return;
        }

        let password = "";
        if ((await file.slice(0, 5).text()) === "EDBK1") {
            password = await showBackupPasswordDialog(false);
            if (!password) return;
        }

        importJsonButton.disabled = true;
        importJsonButton.textContent = "Importing…";
        setMessage(message, mode === "replace" ? "Validating JSON backup and replacing data…" : "Validating JSON backup and adding records…");

        const formData = new FormData();
        formData.append("file", file);
        formData.append("mode", mode);
        formData.append("password", password);

        try {
            const response = await authFetch("/import-json", { method: "POST", body: formData });
            const data = await parseJsonResponse(response);
            const summary = `${data.message || "Import completed."} Imported ${data.imported} record(s); skipped ${data.skipped}.`;
            notify(message, summary, "success", { title: "Import Complete" });
            window.setTimeout(() => window.location.reload(), 2500);
        } catch (error) {
            notify(message, error.message || "JSON import failed. No data was changed.", "error");
        } finally {
            importJsonButton.disabled = false;
            importJsonButton.textContent = "Import";
        }
    });

    const downloadJsonButton = document.getElementById("downloadJsonButton");
    downloadJsonButton?.addEventListener("click", async () => {
        const password = await showBackupPasswordDialog(true);
        if (!password) return;
        try {
            downloadJsonButton.disabled = true;
            downloadJsonButton.textContent = "Preparing…";
            const response = await authFetch("/export-json", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ password })
            });
            if (!response.ok) {
                let detail = "Failed to download the encrypted backup.";
                try { const errorData = await response.json(); detail = errorData.detail || detail; } catch (_) {}
                throw new Error(detail);
            }
            const blob = await response.blob();
            const blobUrl = window.URL.createObjectURL(blob);
            const link = document.createElement("a");
            link.href = blobUrl;
            link.download = "Entry_Desk_Backup.enc";
            document.body.appendChild(link);
            link.click();
            link.remove();
            window.setTimeout(() => window.URL.revokeObjectURL(blobUrl), 1000);
            notify(message, "Encrypted backup exported, including entry records and app settings.", "success", { title: "Backup Exported" });
        } catch (error) {
            notify(message, error.message || "JSON backup failed.", "error");
        } finally {
            downloadJsonButton.disabled = false;
            downloadJsonButton.textContent = "Export";
        }
    });
}

async function initSettingsPage() {
    const form = document.getElementById("settingsForm");
    if (!form) return;
    const message = document.getElementById("settingsMessage");
    const editor = document.getElementById("customFieldsEditor");
    const saveButton = document.getElementById("saveSettingsButton");
    initSettingsAccordion();
    initBackupControls(message);
    enhanceDateInput(form.elements.namedItem("event_date"), DATE_DEFAULT_FORMAT);
    const layout = document.querySelector(".settings-layout");
    const discardButton = document.getElementById("discardSettingsButton");
    const setSettingsLoading = (isLoading) => {
        setSkeleton(layout, isLoading);
        // inert stops typing into fields that the response is about to overwrite.
        form.querySelectorAll(".settings-accordion-content").forEach((content) => { content.inert = isLoading; });
        saveButton.disabled = isLoading;
        discardButton.disabled = isLoading;
    };
    setSettingsLoading(true);
    try {
        const config = await parseJsonResponse(await authFetch("/api/settings", { cache: "no-store" }));
        populateSettingsForm(form, editor, config);
        setSettingsLoading(false);
    } catch (error) {
        setSettingsLoading(false);
        notify(message, `Could not load settings: ${error.message}`, "error");
        saveButton.disabled = true;
        return;
    }
    const showFieldNotice = (text, type) => notify(message, text, type);
    document.getElementById("addCustomField").addEventListener("click", () => {
        if (customFieldsState.length >= CUSTOM_FIELD_MAX) {
            notify(message, `You can add up to ${CUSTOM_FIELD_MAX} custom fields.`, "warning");
            return;
        }
        openCustomFieldModal(null, (text) => showFieldNotice(text, "success"));
    });
    initCustomFieldReorder(editor, (text) => showFieldNotice(text, "info"));
    editor.addEventListener("click", (event) => {
        const row = event.target.closest(".custom-field-row");
        if (!row || !editor.contains(row)) return;
        const key = row.dataset.fieldKey;
        if (event.target.closest("[data-edit-field]")) {
            openCustomFieldModal(key, (text) => showFieldNotice(text, "success"));
        } else if (event.target.closest("[data-remove-field]")) {
            removeCustomField(key, (text) => showFieldNotice(text, "success"), (text) => showFieldNotice(text, "error"));
        }
    });
    form.addEventListener("input", () => { markSettingsDirty(); updateSettingsPreview(); });
    form.addEventListener("change", () => { markSettingsDirty(); updateSettingsPreview(); });
    window.addEventListener("beforeunload", (event) => {
        if (!settingsIsDirty) return;
        event.preventDefault();
        event.returnValue = "";
    });
    document.getElementById("discardSettingsButton").addEventListener("click", async () => {
        if (!settingsIsDirty) return;
        try {
            const config = await parseJsonResponse(await authFetch("/api/settings", { cache: "no-store" }));
            populateSettingsForm(form, editor, config);
            setMessage(message, "Unsaved changes discarded.", "success");
            showToast("info", "Unsaved changes discarded.");
        } catch (error) { notify(message, `Could not reload settings: ${error.message}`, "error"); }
    });
    const saveSettings = async () => {
        const payload = settingsSnapshot(form, editor);
        let before = {};
        try { before = JSON.parse(settingsInitialSnapshot); } catch (error) { /* no baseline */ }
        setButtonLoading(saveButton, true, "Saving...");
        saveButton.disabled = true;
        try {
            const saved = await parseJsonResponse(await authFetch("/api/settings", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) }));
            appConfig = saved;
            applyAppConfig();
            try { localStorage.setItem("entryDeskPublicConfig", JSON.stringify(saved)); } catch (error) { /* cache is optional */ }
            populateSettingsForm(form, editor, saved);
            notify(message, "Settings saved successfully. Your event pages will use the updated configuration.", "success");
            // Protection takes effect at once on the server; say which pages were locked or opened.
            [["protect_register", "Register"], ["protect_scanner", "Scanner"], ["protect_dashboard", "Dashboard"]].forEach(([key, name]) => {
                if (key in before && before[key] !== saved[key]) showToast(saved[key] ? "success" : "warning", saved[key] ? `${name} page is now locked.` : `${name} page is now open to everyone.`);
            });
            return true;
        } catch (error) {
            notify(message, error.message, "error");
            return false;
        } finally { setButtonLoading(saveButton, false); saveButton.disabled = false; }
    };
    form.addEventListener("submit", (event) => { event.preventDefault(); saveSettings(); });

    let unsavedDialogOpen = false;
    const askAboutChanges = async (leaving) => {
        unsavedDialogOpen = true;
        const choice = await showUnsavedDialog(leaving);
        let done = false;
        if (choice === "save") done = await saveSettings();
        if (choice === "discard") {
            populateSettingsForm(form, editor, JSON.parse(settingsInitialSnapshot));
            done = true;
        }
        unsavedDialogOpen = false;
        return done;
    };

    // Links and "Lock Pages Now" leave the page: ask first, then repeat the click.
    document.addEventListener("click", async (event) => {
        const target = event.target.closest("a[href], [data-lock-session]");
        if (!target || !settingsIsDirty) return;
        if (target.matches("a") && (target.target === "_blank" || target.getAttribute("href").startsWith("#") || event.ctrlKey || event.metaKey || event.shiftKey)) return;
        event.preventDefault();
        event.stopPropagation();
        if (!unsavedDialogOpen && await askAboutChanges(true)) target.click();
    }, true);

    // Browsers cannot show a custom popup while the user switches tabs, so ask on return.
    document.addEventListener("visibilitychange", () => {
        if (document.visibilityState !== "visible" || !settingsIsDirty || unsavedDialogOpen) return;
        if (document.querySelector(".cf-overlay")) return; // another popup is open
        askAboutChanges(false);
    });
}

function initRegistrationPage() {
    const form = document.getElementById("registrationForm");
    const message = document.getElementById("registrationMessage");
    const resultCard = document.getElementById("registrationResult");
    const submitButton = document.getElementById("registrationSubmit");
    const tokenTarget = document.getElementById("resultToken");
    const qrImage = document.getElementById("qrImage");
    const downloadButton = document.getElementById("downloadQrButton");

    const qrBox = qrImage.closest(".qr-box");
    qrImage.addEventListener("load", () => setSkeleton(qrBox, false));
    qrImage.addEventListener("error", () => setSkeleton(qrBox, false));

    const ticketFields = { name: "ticketName" };
    function showTicketDetails(values) {
        Object.entries(ticketFields).forEach(([key, id]) => {
            const node = document.getElementById(id);
            const value = (values[key] || "").trim();
            node.textContent = value || "—";
            node.classList.toggle("is-empty", !value);
        });
    }

    // Live preview: typing a new registration resets an issued ticket.
    form.addEventListener("input", () => {
        if (resultCard.dataset.state === "issued") {
            resultCard.dataset.state = "empty";
            qrImage.removeAttribute("src");
            setSkeleton(qrBox, false);
            setMessage(message, "");
        }
        showTicketDetails(Object.fromEntries(new FormData(form).entries()));
    });

    form.addEventListener("submit", async (event) => {
        event.preventDefault();
        setMessage(message, "Issuing pass…");
        setButtonLoading(submitButton, true, "Issuing pass…");
        // Clear any previous pass so the skeleton, not an old QR, is shown while waiting.
        resultCard.dataset.state = "empty";
        qrImage.removeAttribute("src");
        setSkeleton(qrBox, true);

        const formData = new FormData(form);
        const rawPayload = Object.fromEntries(formData.entries());
        const extraData = {};
        form.querySelectorAll("[data-custom-key]").forEach((input) => { extraData[input.dataset.customKey] = input.type === "checkbox" ? input.checked : (rawPayload[input.name] || ""); delete rawPayload[input.name]; });
        const payload = { name: rawPayload.name || "", extra_data: extraData };
        showTicketDetails(payload);

        try {
            const data = await parseJsonResponse(
                await authFetch("/register", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify(payload),
                })
            );

            tokenTarget.textContent = data.token;
            qrImage.src = data.qr_code_url;
            qrImage.alt = `QR code for token ${data.token}`;
            downloadButton.href = data.qr_code_url;
            downloadButton.download = `${data.token}.png`;
            resultCard.dataset.state = "issued";
            notify(message, "Pass issued. Download the QR or show it at the gate.", "success");
            form.reset();
            if (window.matchMedia("(max-width: 960px)").matches) {
                resultCard.scrollIntoView({ behavior: "smooth", block: "start" });
            }
        } catch (error) {
            setSkeleton(qrBox, false);
            notify(message, error.message, "error");
        } finally {
            setButtonLoading(submitButton, false);
        }
    });
}

// ======================================================
// Scanner Page
// ======================================================

// Maps the existing verification status values (already used by the
// Scan Result card) to the camera card's status classes. Reused here
// so the Camera/Scanner card mirrors the same status without any new
// status variables being introduced.
const CAMERA_STATUS_CLASS_MAP = {
    neutral: "camera-status-default",
    valid: "camera-status-success",
    used: "camera-status-warning",
    invalid: "camera-status-error",
};

function setCameraCardStatus(status) {
    const scannerPanel = document.querySelector(".scanner-panel");
    if (!scannerPanel) return;

    // Remove any previously applied status class so only one is active.
    Object.values(CAMERA_STATUS_CLASS_MAP).forEach((className) => {
        scannerPanel.classList.remove(className);
    });

    const nextClass = CAMERA_STATUS_CLASS_MAP[status] || CAMERA_STATUS_CLASS_MAP.neutral;
    scannerPanel.classList.add(nextClass);
}

function setScanStatus(status, title, message) {
    const container = document.getElementById("scanStatus");
    const titleNode = document.getElementById("scanTitle");
    const messageNode = document.getElementById("scanMessage");

    container.className = `scan-status ${status}`;
    titleNode.textContent = title;
    messageNode.textContent = message;

    // Mirror the same verification status onto the Camera/Scanner card.
    setCameraCardStatus(status);
}

function closeGuestPopup() {
    document.getElementById("guestPopup")?.remove();
    document.removeEventListener("keydown", guestPopupKeyHandler);
}
function guestPopupKeyHandler(event) {
    if (event.key === "Escape") closeGuestPopup();
}
function showGuestPopup(guest) {
    closeGuestPopup();
    const fields = (appConfig && appConfig.custom_fields) || [];
    const extra = guest.extra_data || {};
    const rows = [["Name", guest.name]];
    const known = new Set(["name"]);
    fields.forEach((field) => {
        known.add(field.key);
        let value = extra[field.key];
        if (field.type === "checkbox") value = checkboxText(field, value === true);
        if (field.type === "date") value = formatDateValue(value, field.pattern);
        if (value === undefined || value === null || value === "") return;
        rows.push([field.label || field.key, value]);
    });
    Object.keys(extra).forEach((key) => {
        if (known.has(key) || extra[key] === "" || extra[key] === null) return;
        rows.push([key, extra[key]]);
    });
    const overlay = document.createElement("div");
    overlay.id = "guestPopup";
    overlay.className = "guest-popup-overlay";
    overlay.setAttribute("role", "dialog");
    overlay.setAttribute("aria-modal", "true");
    overlay.setAttribute("aria-label", "Guest details");
    overlay.innerHTML = `
        <div class="guest-popup">
            <div class="guest-popup-badge"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg></div>
            <h2>Entry Allowed</h2>
            <dl class="guest-popup-list">${rows.map(([label, value]) => `<div><dt>${escapeHtml(label)}</dt><dd>${escapeHtml(value)}</dd></div>`).join("")}</dl>
            <button type="button" class="guest-popup-close" aria-label="Close">
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>
            </button>
        </div>`;
    overlay.querySelector(".guest-popup-close").addEventListener("click", closeGuestPopup);
    document.body.appendChild(overlay);
    document.addEventListener("keydown", guestPopupKeyHandler);
    overlay.querySelector(".guest-popup-close").focus();
}

function initScannerPage() {
    const scannerHint = document.getElementById("scannerHint");
    const cameraPill = document.getElementById("cameraPill");
    function setCameraPill(isLive, label) {
        if (!cameraPill) return;
        cameraPill.textContent = label;
        cameraPill.classList.toggle("is-off", !isLive);
    }
    const switchCameraButton = document.getElementById("switchCameraButton");
    let isVerifying = false;
    let lastToken = "";
    let html5QrCode = null;
    let scannerActive = false;
    let scannerBusy = false;
    let currentFacingMode = "environment";
    // Scan Entry On/Off from Settings. Off: the camera is stopped and no pass can be checked.
    let scanAllowed = !appConfig || appConfig.scan_entry_open !== false;
    const SCAN_OFF_MESSAGE = "Scanning is not allowed right now.";

    function setSwitchButtonState(label = "Switch Camera", disabled = false) {
        if (!switchCameraButton) return;
        switchCameraButton.textContent = label;
        switchCameraButton.disabled = disabled;
    }

    // Ignore the camera for `seconds` and show a countdown under it.
    function holdScanner(seconds) {
        const activeHint = () => `Scanner is active using the ${currentFacingMode === "environment" ? "rear" : "front"} camera.`;
        let left = Math.ceil(seconds);

        (function tick() {
            if (!scanAllowed) return; // Scan Entry was switched Off: keep the "not allowed" message
            if (left <= 0) {
                isVerifying = false;
                lastToken = "";
                scannerHint.textContent = activeHint();
                return;
            }
            scannerHint.textContent = `Next scan in ${left}s...`;
            left -= 1;
            window.setTimeout(tick, 1000);
        })();
    }

    async function stopCamera() {
        if (!html5QrCode || !scannerActive) return;
        try { await html5QrCode.stop(); } catch (error) { /* already stopped */ }
        scannerActive = false;
    }

    function applyScanAllowed(allowed, announce = false) {
        scanAllowed = allowed;
        if (!allowed) {
            isVerifying = false;
            lastToken = "";
            setCameraPill(false, "Scanning Off");
            scannerHint.textContent = SCAN_OFF_MESSAGE;
            setScanStatus("invalid", "Scanning Is Off", `${SCAN_OFF_MESSAGE} Ask an admin to turn Scan Entry On in Settings.`);
            setSwitchButtonState("Switch Camera", true);
            stopCamera();
            if (announce) showToast("warning", SCAN_OFF_MESSAGE, { title: "Scanning Is Off" });
        } else {
            setSwitchButtonState("Switch Camera", false);
            setScanStatus("neutral", "Ready to Scan", "Hold a guest QR pass in front of the camera.");
            waitForScannerLibrary();
            if (announce) showToast("success", "Scanning is on again.", { title: "Scanning Is On" });
        }
    }

    async function verifyToken(token) {
        const trimmedToken = token.trim();
        if (!trimmedToken || !scanAllowed) return;

        if (isVerifying || trimmedToken === lastToken) return;

        isVerifying = true;
        let holdSeconds = 2; // used only if the request fails
        lastToken = trimmedToken;
        scannerHint.textContent = "QR detected. Verifying entry...";

        try {
            const response = await authFetch("/verify", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ token: trimmedToken }),
            });

            // Scan Entry was switched Off after this page loaded.
            if (response.status === 403) {
                holdSeconds = 0;
                applyScanAllowed(false, true);
                return;
            }

            // Server gap still running: wait quietly, with no error sound.
            if (response.status === 429) {
                holdSeconds = Number(response.headers.get("Retry-After")) || holdSeconds;
                return;
            }

            const result = await parseJsonResponse(response);
            holdSeconds = result.cooldown_seconds || holdSeconds;

            playScannerFeedback(result.status);

            if (result.status === "VALID") {
                setScanStatus("valid", "Entry Allowed", result.message);
                showToast("success", result.message, { title: "Entry Allowed" });
                if (result.guest) showGuestPopup(result.guest);
            } else if (result.status === "USED") {
                setScanStatus("used", "Already Used", result.message);
                showToast("warning", result.message, { title: "Already Used" });
            } else {
                setScanStatus("invalid", "Invalid QR", result.message);
                showToast("error", result.message, { title: "Invalid QR" });
            }
        } catch (error) {
            playScannerFeedback("INVALID");
            setScanStatus("invalid", "Verification Failed", error.message);
            showToast("error", error.message, { title: "Verification Failed" });
        } finally {
            holdScanner(holdSeconds);
        }
    }

    async function startScanner() {
        if (scannerBusy) return;

        scannerBusy = true;
        const viewport = document.getElementById("scannerViewport");
        setSkeleton(viewport, true);
        setSwitchButtonState(scannerActive ? "Switching..." : "Starting...", true);

        try {
            if (!html5QrCode) {
                html5QrCode = new Html5Qrcode("scannerViewport");
            }

            if (scannerActive) {
                await html5QrCode.stop();
                scannerActive = false;
            }

            await html5QrCode.start(
                { facingMode: currentFacingMode },
                {
                    fps: 10,
                    qrbox: (viewportWidth, viewportHeight) => {
                        const size = Math.floor(Math.min(viewportWidth, viewportHeight) * 0.76);
                        return { width: size, height: size };
                    },
                },
                (decodedText) => verifyToken(decodedText),
                () => {}
            );

            scannerActive = true;
            setCameraPill(true, "Camera Live");
            scannerHint.textContent = `Scanner is active using the ${currentFacingMode === "environment" ? "rear" : "front"} camera.`;
            setScanStatus("neutral", "Ready to Scan", "Hold a guest QR pass in front of the camera.");
            showToast("info", "Camera is ready. Hold a QR pass in front of it.", { title: "Scanner Ready", duration: 2800 });
        } catch (error) {
            setCameraPill(false, "Camera Off");
            scannerHint.textContent = "Camera didn't start. Allow camera access in your browser settings, then reload.";
            setScanStatus("invalid", "Scanner Unavailable", String(error));
            showToast("error", "Allow camera access in your browser settings, then reload.", { title: "Camera Unavailable" });
            throw error;
        } finally {
            scannerBusy = false;
            setSkeleton(viewport, false);
            setSwitchButtonState("Switch Camera", false);
        }
    }

    function waitForScannerLibrary() {
        if (!scanAllowed) return;
        if (typeof Html5Qrcode === "undefined") {
            window.setTimeout(waitForScannerLibrary, 150);
            return;
        }

        startScanner().catch(async () => {
            if (currentFacingMode === "environment") {
                currentFacingMode = "user";
                try {
                    await startScanner();
                } catch {
                    scannerHint.textContent = "Unable to access a compatible camera on this device.";
                }
            }
        });
    }

    switchCameraButton?.addEventListener("click", async () => {
        const previousFacingMode = currentFacingMode;
        currentFacingMode = previousFacingMode === "environment" ? "user" : "environment";

        try {
            await startScanner();
        } catch (error) {
            currentFacingMode = previousFacingMode;
            try {
                await startScanner();
            } catch {
                scannerHint.textContent = "Unable to switch camera on this device.";
                showToast("warning", "Unable to switch camera on this device.");
            }
        }
    });

    // Notice a change of Scan Entry quickly (every 5 s, and when the tab is shown or focused).
    let checkingScan = false;
    async function checkScanAllowed() {
        if (checkingScan || document.visibilityState === "hidden") return;
        checkingScan = true;
        try {
            const response = await fetch("/public-config", { cache: "no-store" });
            if (!response.ok) return;
            const fresh = await response.json();
            const allowed = !fresh || fresh.scan_entry_open !== false;
            if (allowed !== scanAllowed) applyScanAllowed(allowed, true);
        } catch (error) { /* offline: try again later */ }
        finally { checkingScan = false; }
    }
    window.setInterval(checkScanAllowed, 5000);
    document.addEventListener("visibilitychange", checkScanAllowed);
    window.addEventListener("focus", checkScanAllowed);
    checkScanAllowed();

    if (scanAllowed) {
        setSkeleton(document.getElementById("scannerViewport"), true); // covers the library download too
        waitForScannerLibrary();
    } else {
        applyScanAllowed(false);
    }
}

// ======================================================
// Admin Page
// ======================================================

let adminSearchField = "";
let adminFieldLabels = {};
let adminFields = [];
function guestFieldValue(guest, key) {
    const extra = (guest.extra_data || {})[key];
    if (key === "name") return extra !== undefined && extra !== null && extra !== "" ? extra : guest.name;
    return extra !== undefined && extra !== null ? extra : "";
}
// True when the guest has something filled in for this field (an unticked checkbox counts as empty).
function hasFieldEntry(guest, key) {
    const value = guestFieldValue(guest, key);
    return value !== false && String(value ?? "").trim() !== "";
}
// Name column lock (desktop table only; phones show cards without a header row).
// Locked by default; the choice is remembered in this browser.
const NAME_LOCK_STORAGE_KEY = "entryDeskNameLocked";
let isNameColumnLocked = true;
try { isNameColumnLocked = localStorage.getItem(NAME_LOCK_STORAGE_KEY) !== "false"; } catch (error) { /* keep the default */ }

function nameHeaderCell() {
    const action = isNameColumnLocked ? "Unlock" : "Lock";
    const shackle = isNameColumnLocked ? "M8 11V8a4 4 0 0 1 8 0v3" : "M8 11V8a4 4 0 0 1 7.7-1.5";
    return `<th data-col="name"><span class="name-head">Name<button type="button" class="name-lock" data-name-lock aria-pressed="${isNameColumnLocked}" title="${action} the Name column"><svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="${shackle}"/></svg>${action}</button></span></th>`;
}

function applyNameColumnLock() {
    document.getElementById("guestsTableHead")?.closest("table").classList.toggle("name-locked", isNameColumnLocked);
}

function toggleNameColumnLock() {
    isNameColumnLocked = !isNameColumnLocked;
    try { localStorage.setItem(NAME_LOCK_STORAGE_KEY, String(isNameColumnLocked)); } catch (error) { /* not remembered */ }
    applyNameColumnLock();
    const header = document.querySelector('#guestsTableHead th[data-col="name"]');
    if (!header) return;
    header.outerHTML = nameHeaderCell();
    document.querySelector("[data-name-lock]").focus();
}

function renderGuests(guests, activeFilter) {
    const tableBody = document.getElementById("guestsTableBody");
    const tableHead = document.getElementById("guestsTableHead");
    const searchValue = document.getElementById("guestSearch").value.trim().toLowerCase();
    // Show configured fields plus every field imported from a JSON backup, even when it
    // has never been configured in Settings. This keeps the table schema dynamic.
    const importedKeys = [...new Set(guests.flatMap(guest => Object.keys(guest.extra_data || {})))];
    const configuredKeys = new Set(adminFields.map(field => field.key));
    // The built-in Name column already shows common name aliases. All other
    // imported headers remain visible, including headers such as Company,
    // Email, Phone, or arbitrary user-defined labels.
    const nameAliases = new Set(["name", "full name", "guest name", "participant name", "entry name"]);
    const extraColumns = importedKeys.filter(key => !nameAliases.has(String(key).trim().toLowerCase()) && String(key).trim().toLowerCase() !== "extra_data");
    const columns = [
        {key:"name", label:"Name"},
        ...adminFields.map(field => ({key:field.key, label:field.label || field.key, type:field.type, pattern:field.pattern, true_text:field.true_text, false_text:field.false_text})),
        ...extraColumns.filter(key => !configuredKeys.has(key)).map(key => ({key, label:key}))
    // A field with no entry in any record gets no column (the Edit form still shows it).
    // All records are checked, so columns do not change while searching or filtering.
    ].filter(col => col.key === "name" || guests.some(guest => hasFieldEntry(guest, col.key)));
    if (tableHead) tableHead.innerHTML = [nameHeaderCell(), ...columns.slice(1).map(col => `<th>${escapeHtml(col.label)}</th>`), "<th>Status</th>", "<th>QR</th>", "<th>Registered</th>", "<th>Entered</th>", "<th>Actions</th>"].join("");
    const filteredGuests = guests.filter(guest => {
        const searchText = String(guestFieldValue(guest, adminSearchField) ?? "").toLowerCase();
        const matchesSearch = !searchValue || searchText.includes(searchValue);
        const matchesFilter = activeFilter === "all" || (activeFilter === "used" && guest.is_used) || (activeFilter === "not-used" && !guest.is_used);
        return matchesSearch && matchesFilter;
    });
    const colSpan = columns.length + 5;
    if (!filteredGuests.length) {
        const nothingYet = !guests.length;
        tableBody.innerHTML = `<tr><td colspan="${colSpan}" class="empty-state">${nothingYet ? "No guests yet. Register the first guest or import a JSON backup." : "No guests match this search or filter."}</td></tr>`;
        return;
    }
    tableBody.innerHTML = filteredGuests.map(guest => {
        const qrUrl = buildGuestQrUrl(guest);
        const action = guest.is_used ? `<button type="button" class="btn btn--sm" data-reset-entry="${guest.id}">Undo</button>` : `<button type="button" class="btn btn--sm btn--tint" data-manual-entry="${guest.id}">Enter</button>`;
        const dynamicCells = columns.map(col => `<td data-col="${col.key === "name" ? "name" : "field"}" data-label="${escapeHtml(col.label)}">${escapeHtml(col.type === "tel" ? formatPhoneWithCountryCode(guestFieldValue(guest, col.key)) : (col.type === "date" ? formatDateValue(guestFieldValue(guest, col.key), col.pattern) : (col.type === "checkbox" ? checkboxText(col, guestFieldValue(guest, col.key) === true) : (guestFieldValue(guest, col.key) ?? "")))) || "—"}</td>`).join("");
        return `<tr>${dynamicCells}<td data-col="status"><span class="badge ${guest.is_used ? "used" : "not-used"}">${guest.is_used ? "Entered" : "Not Entered"}</span></td><td data-col="qr"><a class="qr-thumb-link" href="${qrUrl}" target="_blank" rel="noopener"><img class="qr-thumb is-pending" src="${qrUrl}" alt="QR code for ${escapeHtml(guest.name)}"></a></td><td class="when" data-col="when" data-label="Registered">${escapeHtml(formatDate(guest.created_at))}</td><td class="when when--entered" data-col="when" data-label="Entered">${escapeHtml(formatDate(guest.entry_at))}</td><td data-col="actions"><div class="row-actions">${action}<button type="button" class="btn btn--sm" data-edit-guest="${guest.id}" title="Edit entry">Edit</button><button type="button" class="btn btn--sm btn--icon" title="Send pass on WhatsApp" aria-label="Send pass to ${escapeHtml(guest.name)} on WhatsApp" data-share-guest="${escapeHtml(JSON.stringify(guest))}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21 4 10 14M21 4l-6.5 17-3.5-7-7-3.5z"/></svg></button><button type="button" class="btn btn--sm btn--icon btn--danger" title="Delete guest" aria-label="Delete ${escapeHtml(guest.name)}" data-delete-guest="${guest.id}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 7h14M10 7V5h4v2M7 7l1 13h8l1-13M10 11v5M14 11v5"/></svg></button></div></td></tr>`;
    }).join("");
}

// Placeholder rows shown while /guests is loading. They reuse the real cells' data-col values, so the
// desktop table and the phone cards keep the same shape when the data arrives.
function renderGuestSkeleton(fields = [], rows = 5) {
    const tableHead = document.getElementById("guestsTableHead");
    const tableBody = document.getElementById("guestsTableBody");
    const labels = fields.map((field) => field.label || field.key);
    tableHead.innerHTML = nameHeaderCell() + [...labels, "Status", "QR", "Registered", "Entered", "Actions"].map((label) => `<th>${escapeHtml(label)}</th>`).join("");
    const cell = (col, modifier = "", extraClass = "") => `<td data-col="${col}"${extraClass ? ` class="${extraClass}"` : ""}><span class="skeleton ${modifier}"></span></td>`;
    const row = `<tr class="skeleton-row" aria-hidden="true">${[
        cell("name"),
        ...fields.map(() => cell("field")),
        cell("status", "skeleton--pill"),
        cell("qr", "skeleton--square"),
        cell("when"),
        cell("when", "", "when--entered"),
        cell("actions", "skeleton--actions"),
    ].join("")}</tr>`;
    tableBody.innerHTML = row.repeat(rows);
}

function setSkeleton(element, isLoading) {
    if (!element) return;
    element.classList.toggle("is-skeleton", isLoading);
    element.setAttribute("aria-busy", String(isLoading));
}

function updateAdminStats(guests) {
    const total = guests.length;
    const used = guests.filter((s) => s.is_used).length;
    const remaining = total - used;

    document.getElementById("statTotal").textContent = String(total);
    document.getElementById("statUsed").textContent = String(used);
    document.getElementById("statRemaining").textContent = String(remaining);

    const percent = total ? Math.round((used / total) * 100) : 0;
    document.getElementById("statPercent").textContent = `${percent}%`;
    document.getElementById("statProgress").style.width = `${percent}%`;
}

function setActiveFilterButton(activeFilter) {
    document.querySelectorAll(".filter-chip").forEach((button) => {
        button.classList.toggle("active", button.dataset.filter === activeFilter);
    });
}

function initDashboardPage() {
    const message = document.getElementById("adminMessage");
    const guestSearch = document.getElementById("guestSearch");
    const refreshButton = document.getElementById("refreshGuests");
    const tableBody = document.getElementById("guestsTableBody");
    const filterButtons = document.querySelectorAll(".filter-chip");
    let guests = [];
    let activeFilter = "all";
    let hasLoaded = false;
    let showingSkeleton = false;
    // Image load/error events don't bubble, so listen in the capture phase.
    const settleThumb = (event) => event.target.classList?.remove("is-pending");
    tableBody.addEventListener("load", settleThumb, true);
    tableBody.addEventListener("error", settleThumb, true);
    const summary = document.querySelector(".summary");

    // Build the edit form from the configured dynamic fields plus any fields
    // that arrived through a JSON data import.
    const editOverlay = document.createElement("div");
    editOverlay.id = "editEntryOverlay";
    editOverlay.className = "auth-overlay edit-page";
    editOverlay.hidden = true;
    editOverlay.innerHTML = `<section class="auth-card" role="dialog" aria-modal="true" aria-labelledby="editEntryTitle">
        <h2 id="editEntryTitle">Edit Entry</h2><p>Update the entry details. QR code and check-in history will remain unchanged.</p>
        <form id="editEntryForm" class="auth-form"><div id="editEntryFields"></div>
        <div id="editEntryError" class="inline-message" aria-live="polite"></div>
        <div class="page-actions edit-actions"><button type="button" id="cancelEditEntry" class="btn">Cancel</button><button type="submit" id="saveEditEntry" class="btn btn--primary">Save Changes</button></div></form></section>`;
    document.body.appendChild(editOverlay);
    const editForm = editOverlay.querySelector("#editEntryForm");
    const editFieldsContainer = editOverlay.querySelector("#editEntryFields");
    let editingGuestId = null;
    let editingGuestToken = "";

    function openEditEntry(guest) {
        editingGuestId = guest.id;
        editingGuestToken = guest.token;
        const extra = guest.extra_data && typeof guest.extra_data === "object" ? guest.extra_data : {};
        const definitions = [...adminFields];
        const defined = new Set(definitions.map(field => String(field.key)));
        Object.keys(extra).forEach(key => {
            if (!defined.has(key) && !["name", "extra_data"].includes(key.toLowerCase())) {
                definitions.push({ key, label: key, type: "text", required: false, options: [] });
            }
        });
        const makeControl = field => {
            const key = String(field.key || "");
            const value = extra[key] ?? "";
            const type = field.type || "text";
            const id = `editField_${key.replace(/[^A-Za-z0-9_-]/g, "_")}`;
            if (type === "checkbox") { const isOn = value === true || String(value).toLowerCase() === "true"; return `<label class="field" for="${escapeHtml(id)}"><span>${requiredLabel(field)}</span><input id="${escapeHtml(id)}" type="checkbox" data-edit-key="${escapeHtml(key)}" data-true-text="${escapeHtml(checkboxText(field, true))}" data-false-text="${escapeHtml(checkboxText(field, false))}" ${isOn ? "checked" : ""}><span class="checkbox-state" data-checkbox-state>${escapeHtml(checkboxText(field, isOn))}</span></label>`; }
            if (type === "select") {
                const options = (field.options || []).map(option => `<option value="${escapeHtml(option)}" ${String(value) === String(option) ? "selected" : ""}>${escapeHtml(option)}</option>`).join("");
                return `<label class="field">${requiredLabel(field)}<select id="${escapeHtml(id)}" data-edit-key="${escapeHtml(key)}" ${field.required ? "required" : ""}><option value="">Select…</option>${options}</select></label>`;
            }
            if (type === "textarea") return `<label class="field">${requiredLabel(field)}<textarea id="${escapeHtml(id)}" data-edit-key="${escapeHtml(key)}" maxlength="${Number(field.max_length || 5000)}" ${field.required ? "required" : ""}>${escapeHtml(value)}</textarea></label>`;
            const supported = ["text", "email", "tel", "number", "date", "url"].includes(type) ? type : "text";
            if (supported === "tel") return `<label class="field">${requiredLabel(field)}<input id="${escapeHtml(id)}" type="tel" data-edit-key="${escapeHtml(key)}" data-phone-digits value="${escapeHtml(value)}" inputmode="numeric" minlength="10" pattern="[0-9]{10}" title="Enter exactly 10 digits" ${field.required ? "required" : ""}></label>`;
            return `<label class="field">${requiredLabel(field)}<input id="${escapeHtml(id)}" type="${supported}" data-edit-key="${escapeHtml(key)}" value="${escapeHtml(value)}" maxlength="${supported === "number" ? "" : Number(field.max_length || 5000)}" ${field.required ? "required" : ""} ${field.min !== undefined && field.min !== null ? `min="${escapeHtml(field.min)}"` : ""} ${field.max !== undefined && field.max !== null ? `max="${escapeHtml(field.max)}"` : ""}></label>`;
        };
        editFieldsContainer.innerHTML = `<label class="field"><span>Name<span class="required-mark" aria-hidden="true">*</span></span><input id="editEntryName" name="name" required maxlength="120" value="${escapeHtml(guest.name || "")}"></label>` + definitions.map(makeControl).join("");
        editFieldsContainer.querySelectorAll('input[type="checkbox"][data-edit-key]').forEach((box) => box.addEventListener("change", () => {
            const state = box.parentElement.querySelector("[data-checkbox-state]");
            if (state) state.textContent = box.checked ? box.dataset.trueText : box.dataset.falseText;
        }));
        editFieldsContainer.querySelectorAll("input[data-phone-digits]").forEach((input) => input.addEventListener("input", (event) => limitToPhoneDigits(input, event)));
        definitions.forEach((field) => {
            if (field.type !== "date") return;
            const dateInput = Array.from(editFieldsContainer.querySelectorAll("input[type=date][data-edit-key]")).find((node) => node.dataset.editKey === String(field.key || ""));
            if (dateInput) { dateInput.placeholder = field.placeholder || DATE_DEFAULT_PLACEHOLDER; enhanceDateInput(dateInput, field.pattern); }
        });
        setMessage(editOverlay.querySelector("#editEntryError"), "");
        editOverlay.hidden = false;
        editOverlay.style.display = "block";
        editOverlay.scrollTop = 0;
        editSnapshot = readEditValues();
        editOverlay.querySelector("#editEntryName").focus();
    }

    let editSnapshot = "";
    let askingToSave = false;

    function readEditValues() {
        const controls = editFieldsContainer.querySelectorAll("#editEntryName, [data-edit-key]");
        return JSON.stringify(Array.from(controls, (input) => input.type === "checkbox" ? input.checked : input.value));
    }

    function hasUnsavedEdits() {
        return !editOverlay.hidden && readEditValues() !== editSnapshot;
    }

    // Cancel / Escape: close at once when nothing changed, otherwise ask first.
    async function requestCloseEditEntry() {
        // Ignore while a save is running or the question is already on screen.
        if (askingToSave || editOverlay.querySelector("#saveEditEntry").disabled) return;
        if (!hasUnsavedEdits()) { closeEditEntry(); return; }
        askingToSave = true;
        const choice = await showConfirmDialog({
            title: "Save Changes?",
            message: "You have unsaved changes to this entry.",
            confirmLabel: "Save Changes",
            cancelLabel: "Keep Editing",
            extraLabel: "Discard"
        });
        askingToSave = false;
        if (choice === "extra") closeEditEntry();
        else if (choice === true) editForm.requestSubmit();
    }

    // Refreshing or leaving the page shows the browser's own warning.
    window.addEventListener("beforeunload", (event) => {
        if (!hasUnsavedEdits()) return;
        event.preventDefault();
        event.returnValue = "";
    });

    function closeEditEntry() {
        editOverlay.hidden = true;
        editOverlay.style.display = "none";
        editingGuestId = null;
    }
    editOverlay.querySelector("#cancelEditEntry").addEventListener("click", requestCloseEditEntry);
    // Taps outside the window are deliberately ignored.
    document.addEventListener("keydown", event => { if (event.key === "Escape" && !editOverlay.hidden) { event.preventDefault(); requestCloseEditEntry(); } });
    editForm.addEventListener("submit", async event => {
        event.preventDefault();
        if (editingGuestId === null) return;
        const saveButton = editOverlay.querySelector("#saveEditEntry");
        const extraData = { ...(guests.find(item => String(item.id) === String(editingGuestId))?.extra_data || {}) };
        editFieldsContainer.querySelectorAll("[data-edit-key]").forEach(input => {
            extraData[input.dataset.editKey] = input.type === "checkbox" ? input.checked : input.value;
        });
        saveButton.disabled = true;
        saveButton.textContent = "Saving…";
        setMessage(editOverlay.querySelector("#editEntryError"), "Saving changes…");
        try {
            const response = await authFetch(`/guest/${editingGuestId}?token=${encodeURIComponent(editingGuestToken)}`, {
                method: "PUT",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ name: editFieldsContainer.querySelector("#editEntryName").value, extra_data: extraData })
            });
            await parseJsonResponse(response);
            closeEditEntry();
            await loadGuests("Entry updated successfully.");
        } catch (error) {
            notify(editOverlay.querySelector("#editEntryError"), error.message || "Could not update this entry.", "error");
        } finally {
            saveButton.disabled = false;
            saveButton.textContent = "Save Changes";
        }
    });

    // The skeleton is shown on the first load and on Refresh; reloads after edit, delete or
    // import keep the current table on screen.
    async function loadGuests(successMessage = null, withSkeleton = !hasLoaded) {
        setMessage(message, "Loading guests…");
        refreshButton.disabled = true;
        if (withSkeleton) {
            showingSkeleton = true;
            setSkeleton(summary, true);
            renderGuestSkeleton(hasLoaded ? adminFields : (appConfig?.custom_fields || []));
        }

        try {
            const [guestData, publicConfig] = await Promise.all([
                authFetch("/guests", { cache: "no-store" }).then(parseJsonResponse),
                fetch("/public-config", { cache: "no-store" }).then(parseJsonResponse)
            ]);
            guests = guestData;
            hasLoaded = true;
            showingSkeleton = false;
            adminFields = publicConfig.custom_fields || [];
            adminSearchField = publicConfig.search_field || (adminFields.find(f => f.unique)?.key || "name");
            // Do not search by a field that is hidden because it has no entries.
            if (!guests.some(guest => hasFieldEntry(guest, adminSearchField))) adminSearchField = "name";
            adminFieldLabels = { name: "Name", ...Object.fromEntries(adminFields.map(f=>[f.key,f.label||f.key])) };
            guestSearch.placeholder = `Search by ${adminFieldLabels[adminSearchField] || adminSearchField}`;
            guestSearch.setAttribute("aria-label", guestSearch.placeholder);
            updateAdminStats(guests);
            renderGuests(guests, activeFilter);
            setMessage(message, successMessage || `${guests.length} ${guests.length === 1 ? "guest" : "guests"} registered.`, "success");
            if (successMessage) showToast("success", successMessage);
        } catch (error) {
            showingSkeleton = false;
            tableBody.innerHTML =
                '<tr><td colspan="7" class="empty-state">Couldn\'t load the guest list. Check your connection, then tap Refresh.</td></tr>';
            notify(message, error.message, "error");
        } finally {
            setSkeleton(summary, false);
            refreshButton.disabled = false;
        }
    }

    function updateGuestState(guestId, updates) {
        guests = guests.map((s) =>
            String(s.id) !== String(guestId) ? s : { ...s, ...updates }
        );
    }

    tableBody.addEventListener("click", async (event) => {
        const shareButton = event.target.closest("button[data-share-guest]");

        if (shareButton) {
            try {
                const guest = JSON.parse(shareButton.dataset.shareGuest);
                const qrUrl = window.location.origin + buildGuestQrUrl(guest);

                // The phone number lives in a custom registration field (for example, "Mobile").
                const extraData = guest.extra_data && typeof guest.extra_data === "object"
                    ? guest.extra_data
                    : {};
                const phoneField = adminFields.find((field) => {
                    const identity = `${field.key || ""} ${field.label || ""}`.toLowerCase();
                    return field.type === "tel" || /mobile|phone|contact|whatsapp|telephone/.test(identity);
                });
                const phoneCandidates = [
                    ...(phoneField ? [extraData[phoneField.key]] : []),
                    ...Object.entries(extraData)
                        .filter(([key]) => /mobile|phone|contact|whatsapp|telephone/i.test(key))
                        .map(([, value]) => value),
                ];
                let rawPhone = phoneCandidates.find((value) => value !== undefined && value !== null && String(value).trim() !== "");
                let phone = String(rawPhone || "").replace(/\\D/g, "");
                // Support common Indian formats: 10 digits, 0 + 10 digits, or 91 + 10 digits.
                if (phone.length === 11 && phone.startsWith("0")) phone = phone.slice(1);
                if (phone.length === 10) phone = "91" + phone;
                if (phone.length === 12 && phone.startsWith("91")) {
                    // Valid Indian international format.
                } else if (phone.length < 8 || phone.length > 15) {
                    phone = "";
                }

                if (!phone) {
                    notify(message, "This guest has no valid phone number to share to. Check the mobile number field.", "warning");
                    return;
                }

                const whatsappMessage =
                    `Hello ${guest.name},\n\nYour entry QR code is ready.\n\nPlease show this QR code at the gate for entry.\n\nQR Link:\n${qrUrl}\n\nThank you.`;
                window.open(`https://wa.me/${phone}?text=${encodeURIComponent(whatsappMessage)}`, "_blank");
                showToast("info", `Opening WhatsApp for ${guest.name}…`);
            } catch (error) {
                console.error(error);
                notify(message, "Could not open WhatsApp for this guest.", "error");
            }
            return;
        }

        const editButton = event.target.closest("button[data-edit-guest]");
        if (editButton) {
            const guest = guests.find(item => String(item.id) === String(editButton.dataset.editGuest));
            if (guest) openEditEntry(guest);
            return;
        }

        const button = event.target.closest(
            "button[data-manual-entry], button[data-reset-entry], button[data-delete-guest]"
        );

        if (!button) return;

        const guestId =
            button.dataset.manualEntry ||
            button.dataset.resetEntry ||
            button.dataset.deleteGuest;

        // Taken before any confirm dialog, so it matches the row that was clicked.
        const tokenQuery = `?token=${encodeURIComponent(guests.find((item) => String(item.id) === String(guestId))?.token || "")}`;

        const isResetAction = Boolean(button.dataset.resetEntry);
        const isDeleteAction = Boolean(button.dataset.deleteGuest);

        if (isResetAction && !(await showConfirmDialog({ title: "Undo Check-In?", message: "Undo this check-in? The pass will work again.", confirmLabel: "Undo Check-In" }))) return;
        if (isDeleteAction && !(await showConfirmDialog({ title: "Delete Guest?", message: "Are you sure you want to delete this guest? This cannot be undone.", confirmLabel: "Delete", danger: true }))) return;

        const defaultHtml = button.innerHTML;
        button.disabled = true;
        // Enter / Undo: keep its original footprint in a fixed-size slot and let the
        // longer "Updating…" label grow towards the left, so Edit, Share and Delete stay put.
        let slot = null;
        if (!button.classList.contains("btn--icon")) {
            const box = button.getBoundingClientRect();
            slot = document.createElement("span");
            slot.className = "row-action-slot";
            slot.style.width = `${box.width}px`;
            slot.style.height = `${box.height}px`;
            button.before(slot);
            slot.append(button);
            button.classList.add("is-updating");
            button.textContent = "Updating…";
        }

        try {
            if (button.dataset.manualEntry) {
                const data = await parseJsonResponse(
                    await authFetch(`/manual-entry/${guestId}${tokenQuery}`, { method: "POST" })
                );
                updateGuestState(guestId, { is_used: true, entry_at: data.entry_at });
                renderGuests(guests, activeFilter);
                updateAdminStats(guests);
                notify(message, data.message, "success");
                return;
            }

            if (button.dataset.resetEntry) {
                const data = await parseJsonResponse(
                    await authFetch(`/reset-entry/${guestId}${tokenQuery}`, { method: "POST" })
                );
                updateGuestState(guestId, { is_used: false, entry_at: data.entry_at });
                renderGuests(guests, activeFilter);
                updateAdminStats(guests);
                setMessage(message, data.message, "success");
                showToast("info", data.message, { title: "Check-In Undone" });
                return;
            }

            const data = await parseJsonResponse(
                await authFetch(`/guest/${guestId}${tokenQuery}`, { method: "DELETE" })
            );
            // Reload because the remaining guests have been renumbered.
            await loadGuests(data.message);
        } catch (error) {
            button.disabled = false;
            button.innerHTML = defaultHtml;
            if (slot) { button.classList.remove("is-updating"); slot.replaceWith(button); }
            notify(message, error.message, "error");
        }
    });

    guestSearch.addEventListener("input", () => { if (!showingSkeleton) renderGuests(guests, activeFilter); });

    filterButtons.forEach((button) => {
        button.addEventListener("click", () => {
            activeFilter = button.dataset.filter;
            setActiveFilterButton(activeFilter);
            if (!showingSkeleton) renderGuests(guests, activeFilter);
        });
    });

    refreshButton.addEventListener("click", () => loadGuests("Guest list refreshed.", true));

    // The header row is rebuilt on every render, so the click is delegated to the row.
    document.getElementById("guestsTableHead").addEventListener("click", (event) => {
        if (event.target.closest("[data-name-lock]")) toggleNameColumnLock();
    });
    applyNameColumnLock();

    setActiveFilterButton(activeFilter);
    loadGuests();
}

// An open page that is not protected checks the settings again (every 10 s, and when the tab
// is shown or focused). Once the page has become protected it reloads, which shows the login screen.
function watchPageProtection(settingKey) {
    let checking = false;
    const check = async () => {
        if (checking || document.visibilityState === "hidden") return;
        checking = true;
        try {
            const response = await fetch("/public-config", { cache: "no-store" });
            if (!response.ok) return;
            const fresh = await response.json();
            if (!fresh || typeof fresh !== "object") return;
            try { localStorage.setItem("entryDeskPublicConfig", JSON.stringify(fresh)); } catch (error) { /* cache is optional */ }
            const token = getAuthToken();
            if (fresh[settingKey] === true && !(token && !isTokenExpired(token))) {
                queueToast("info", "This page is now locked. Enter the staff password to continue.");
                window.location.reload();
            }
        } catch (error) { /* offline: try again later */ }
        finally { checking = false; }
    };
    window.setInterval(check, 10000);
    document.addEventListener("visibilitychange", check);
    window.addEventListener("focus", check);
}

// ======================================================
// Event Listeners
// ======================================================

document.addEventListener("DOMContentLoaded", async () => {
    enableSessionLockButtons();
    flushQueuedToast();
    await loadPublicConfig();

    // Home is always open and Settings is always locked. The other pages follow the
    // "Page protection" settings; the server enforces the same rule on their APIs.
    const pages = {
        registration: { init: initRegistrationPage, isProtected: appConfig?.protect_register === true, key: "protect_register" },
        scanner: { init: initScannerPage, isProtected: appConfig?.protect_scanner !== false, key: "protect_scanner" },
        dashboard: { init: initDashboardPage, isProtected: appConfig?.protect_dashboard !== false, key: "protect_dashboard" },
        settings: { init: initSettingsPage, isProtected: true },
    };
    const current = pages[page];
    if (!current) return;

    if (current.isProtected) {
        protectPage(current.init);
        return;
    }

    const mainContent = document.getElementById("mainContent");
    if (mainContent) {
        document.body.classList.add("auth-ready");
        mainContent.style.display = "block";
        mainContent.setAttribute("aria-hidden", "false");
    }
    current.init();
    if (current.key) watchPageProtection(current.key);
});

// ======================================================
// Theme (Light / Dark / System)
// ======================================================
// Additive feature only — does not alter any code above.
// Reads localStorage key "theme" (nothing in the app writes it any more) with possible values
// "light", "dark", "system". Applies the resolved theme via
// the data-theme attribute on <html>, which style.css uses to
// override the existing CSS variables (--bg, --card-bg, etc.).

const THEME_STORAGE_KEY = "theme";
let themeMediaQuery = null;

// Returns "dark" or "light" based on the OS/browser preference.
function getSystemTheme() {
    return window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches
        ? "dark"
        : "light";
}

// Applies the given theme preference ("light" | "dark" | "system")
// to the document by resolving it to an actual "light"/"dark" value.
function applyTheme(theme) {
    const resolved = theme === "system" ? getSystemTheme() : theme;
    document.documentElement.setAttribute("data-theme", resolved);
}

// Reads the saved preference (defaulting to "system") and applies it.
// Returns the preference that was loaded.
function loadTheme() {
    const saved = localStorage.getItem(THEME_STORAGE_KEY) || "system";
    applyTheme(saved);
    return saved;
}

// Watches the OS color-scheme preference so that, while the site is
// open with "System" selected, the theme updates live if the user
// switches their OS theme.
function listenForSystemTheme() {
    if (!window.matchMedia) return;
    if (themeMediaQuery) return; // already listening

    themeMediaQuery = window.matchMedia("(prefers-color-scheme: dark)");
    const handleChange = () => {
        const current = localStorage.getItem(THEME_STORAGE_KEY) || "system";
        if (current === "system") {
            applyTheme("system");
        }
    };

    if (themeMediaQuery.addEventListener) {
        themeMediaQuery.addEventListener("change", handleChange);
    } else if (themeMediaQuery.addListener) {
        // Safari < 14 fallback
        themeMediaQuery.addListener(handleChange);
    }
}

// Apply the saved/system theme as early as possible (script.js runs
// at the end of <body>, before the DOMContentLoaded/paint settles)
// to avoid a flash of the wrong theme.
loadTheme();
listenForSystemTheme();


// Every popup window is a full-screen page: size it to the area above the on-screen keyboard.
// An open window is a real page: the app behind it is hidden and the document itself scrolls
// and zooms. No keyboard measuring or forced scrolling, so the browser handles both natively.
let topWindow = null;
let appScroll = 0;
function syncWindows() {
    const layer = (el) => Number(getComputedStyle(el).zIndex) || 0;
    const open = [...document.body.children].filter((el) => el.classList.contains("auth-overlay") && !el.hidden && el.style.display !== "none");
    // Highest layer wins; among equals, the one added last.
    const next = open.reduce((top, el) => (!top || layer(el) >= layer(top) ? el : top), null);
    if (next === topWindow) return;
    if (topWindow) topWindow.savedScroll = window.scrollY;
    else appScroll = window.scrollY;
    topWindow?.classList.remove("window-top");
    next?.classList.add("window-top");
    document.documentElement.classList.toggle("window-open", Boolean(next));
    document.body.classList.toggle("window-open", Boolean(next));
    topWindow = next;
    window.scrollTo({ top: next ? next.savedScroll || 0 : appScroll, behavior: "instant" });
}
new MutationObserver(syncWindows).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["style", "hidden"] });
syncWindows();
