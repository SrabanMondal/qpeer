// QPeer site: scroll story and the waitlist form. No libraries, no tracking.

document.documentElement.classList.add("js");

const reduceMotion = window.matchMedia(
  "(prefers-reduced-motion: reduce)",
).matches;

/* ---------- Scroll reveals ---------- */
const revealables = document.querySelectorAll("[data-reveal]");
if (reduceMotion || !("IntersectionObserver" in window)) {
  for (const el of revealables) el.classList.add("is-in");
} else {
  const revealer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        entry.target.classList.add("is-in");
        revealer.unobserve(entry.target);
      }
    },
    { rootMargin: "0px 0px -8% 0px", threshold: 0.12 },
  );
  for (const el of revealables) revealer.observe(el);
}

/* ---------- Hero tickers: a wait that shrinks, a counter that calls ---------- */
const waitTick = document.querySelector('[data-tick="wait"]');
const callTick = document.querySelector('[data-tick="call"]');
if (waitTick && callTick && !reduceMotion) {
  let wait = 14;
  let call = 8;
  const swap = (el, text) => {
    el.classList.add("is-ticking");
    setTimeout(() => {
      el.textContent = text;
      el.classList.remove("is-ticking");
    }, 260);
  };
  setInterval(() => {
    if (document.hidden) return;
    wait = wait <= 4 ? 14 : wait - 2;
    call = call >= 14 ? 8 : call + 1;
    swap(waitTick, `~${wait} min`);
    setTimeout(() => swap(callTick, `#${call}`), 600);
  }, 3200);
}

/* ---------- Running it: the sticky phone follows the step in view ---------- */
const steps = document.querySelectorAll(".run-step");
const screens = document.querySelectorAll(".screens img");
if (steps.length && screens.length && "IntersectionObserver" in window) {
  const show = (index) => {
    steps.forEach((s, i) => {
      s.classList.toggle("is-on", i === index);
    });
    screens.forEach((img, i) => {
      img.classList.toggle("is-on", i === index);
    });
  };
  const stepper = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) show(Number(entry.target.dataset.screen));
      }
    },
    { rootMargin: "-45% 0px -45% 0px" },
  );
  for (const s of steps) stepper.observe(s);
}

/** API origin. Also listed in connect-src in /_headers: change both together. */
const API_BASE = "https://qpeer-api-production.qpeer-api.workers.dev";

/** Same rule as WaitlistBody.whatsapp in packages/shared/src/pilot.ts. */
const PHONE_RE = /^\+?[0-9 ]{7,16}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const form = document.getElementById("waitlist-form");

if (form) {
  const thanks = document.getElementById("waitlist-thanks");
  const isBusiness = document.getElementById("is-business");
  const businessFields = document.getElementById("business-fields");
  const submit = document.getElementById("waitlist-submit");
  const formError = document.getElementById("form-error");
  const email = document.getElementById("email");
  const whatsapp = document.getElementById("whatsapp");

  const doors = document.querySelectorAll(".door");
  if (doors.length) form.classList.add("doors-on");

  /** Shows the business fields and marks the matching door. */
  function setBusiness(on) {
    isBusiness.checked = on;
    businessFields.hidden = !on;
    isBusiness.setAttribute("aria-expanded", String(on));
    for (const door of doors) {
      const pressed = (door.dataset.door === "business") === on;
      door.setAttribute("aria-pressed", String(pressed));
    }
  }

  isBusiness.addEventListener("change", () => {
    setBusiness(isBusiness.checked);
    if (isBusiness.checked) document.getElementById("business-name").focus();
  });

  // The two doors (and the hero buttons that lead to them) pick a side.
  for (const el of document.querySelectorAll("[data-door]")) {
    el.addEventListener("click", () => {
      setBusiness(el.dataset.door === "business");
    });
  }

  function fieldError(input, message) {
    const el = document.getElementById(`${input.id}-error`);
    if (message) {
      input.setAttribute("aria-invalid", "true");
      el.textContent = message;
      el.hidden = false;
    } else {
      input.removeAttribute("aria-invalid");
      el.textContent = "";
      el.hidden = true;
    }
  }

  function showError(message) {
    formError.textContent = message;
    formError.hidden = !message;
  }

  for (const input of [email, whatsapp]) {
    input.addEventListener("input", () => {
      if (input.getAttribute("aria-invalid")) fieldError(input, "");
    });
  }

  function value(name) {
    const v = form.elements[name].value.trim();
    return v === "" ? undefined : v;
  }

  function validate() {
    let first = null;
    const e = email.value.trim();
    if (!EMAIL_RE.test(e)) {
      fieldError(
        email,
        e
          ? "That email doesn't look right. Check it and try again."
          : "Enter your email.",
      );
      first = email;
    } else fieldError(email, "");
    const w = whatsapp.value.trim();
    if (w && !PHONE_RE.test(w)) {
      fieldError(whatsapp, "Use digits only, like +91 98765 43210.");
      first = first || whatsapp;
    } else fieldError(whatsapp, "");
    if (first) first.focus();
    return !first;
  }

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    showError("");
    if (!validate()) return;

    const business = isBusiness.checked;
    const body = {
      email: email.value.trim(),
      isBusiness: business,
      businessName: business ? value("businessName") : undefined,
      businessType: business ? value("businessType") : undefined,
      city: business ? value("city") : undefined,
      whatsapp: value("whatsapp"),
      source: "home",
      website: form.elements.website.value,
    };

    submit.disabled = true;
    submit.textContent = "Joining…";
    try {
      const res = await fetch(`${API_BASE}/v1/waitlist`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (res.ok) {
        form.hidden = true;
        thanks.hidden = false;
        thanks.querySelector("h3").focus();
        return;
      }
      if (res.status === 429) {
        showError("Too many tries, try again later.");
      } else if (res.status === 400) {
        const data = await res.json().catch(() => ({}));
        const issues = Array.isArray(data.details) ? data.details : [];
        const paths = issues.map((i) => i.path);
        if (paths.includes("email"))
          fieldError(
            email,
            "That email doesn't look right. Check it and try again.",
          );
        if (paths.includes("whatsapp"))
          fieldError(whatsapp, "Use digits only, like +91 98765 43210.");
        showError("Something in the form needs a fix. Check the fields above.");
      } else {
        showError(
          "We couldn't add you just now. Please try again in a minute.",
        );
      }
    } catch {
      showError("We couldn't reach QPeer. Check your internet and try again.");
    } finally {
      submit.disabled = false;
      submit.textContent = "Join the waitlist";
    }
  });
}
