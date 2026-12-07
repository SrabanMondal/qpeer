// QPeer site: the waitlist form. No libraries, no tracking.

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

  isBusiness.addEventListener("change", () => {
    businessFields.hidden = !isBusiness.checked;
    isBusiness.setAttribute("aria-expanded", String(isBusiness.checked));
    if (isBusiness.checked) document.getElementById("business-name").focus();
  });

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
