// Runs in Chrome's isolated world. No data is passed to the form during inspection.
export async function employer(url, action, packet) {
  if (location.href.split("#")[0] !== url) throw Error("Different job page");
  const pause = (ms) => new Promise((r) => setTimeout(r, ms));
  const form = document.querySelector("form#application-form");
  if (!form) return null;
  const lever = location.hostname === "jobs.lever.co";
  const text = (node) => node?.textContent.replace(/\s+/g, " ").trim();
  const controls = () =>
    Array.from(form.querySelectorAll("input,textarea,select")).filter(
      (e) =>
        !e.disabled &&
        e.type !== "hidden" &&
        e.getAttribute("aria-hidden") !== "true" &&
        (e.name || e.id) &&
        !/captcha|turnstile/i.test(e.name || e.id) &&
        (e.type === "file" || e.getClientRects().length),
    );
  const grouped = (e) =>
    lever && e.type === "checkbox" && e.closest('[data-qa="checkboxes"]');
  const key = (e) =>
    grouped(e)
      ? JSON.stringify([e.name, e.value])
      : lever
        ? e.name
        : e.id || e.name;
  const combo = (e) => e.role === "combobox";
  function inspect() {
    const fields = [];
    for (const e of controls()) {
      const id = key(e);
      const li = e.closest(".application-question");
      const fileLabel =
        e.type === "file"
          ? { resume: "Résumé / CV", cover_letter: "Cover letter" }[id]
          : null;
      const label = (
        fileLabel ||
        text(li?.querySelector(".application-label")) ||
        text(document.getElementById(e.getAttribute("aria-labelledby"))) ||
        e.getAttribute("aria-label") ||
        text(e.labels?.[0]) ||
        e.placeholder ||
        id
      )
        .replace(/[✱*]$/, "")
        .trim();
      const required =
        e.required ||
        e.getAttribute("aria-required") === "true" ||
        !!li?.querySelector(".required");
      if (e.type === "radio" && fields.some((f) => f.id === id)) continue;
      const type = combo(e) ? "combo" : e.type;
      let options;
      if (type === "select-one")
        options = Array.from(e.options, (o) => [o.value, o.text.trim()]).filter(
          (o) => o[0],
        );
      if (type === "radio")
        options = controls()
          .filter((x) => key(x) === id)
          .map((x) => [x.value, x.value]);
      if (
        fields.some((f) => f.id === id) ||
        ![
          "combo",
          "select-one",
          "radio",
          "file",
          "textarea",
          "checkbox",
          "text",
          "url",
          "email",
          "tel",
          "number",
          "date",
        ].includes(type)
      )
        throw Error("Complex form");
      if (grouped(e)) {
        fields.push({
          id,
          group: e.name,
          groupRequired: required,
          label: label + " · " + e.value,
          type,
          required: false,
        });
      } else
        fields.push({ id, label, type, required, options, max: e.maxLength });
    }
    return fields;
  }
  const fields = inspect();
  if (action === "inspect") return fields;
  const signature = (a) =>
    JSON.stringify(a, [
      "id",
      "label",
      "type",
      "required",
      "options",
      "max",
      "group",
      "groupRequired",
    ]);
  if (signature(fields) !== signature(packet.fields)) {
    if (action === "submit") return "changed";
    throw Error("Questions changed");
  }
  function selected(e) {
    const root =
      e.closest('[class*="__control"],[class*="-control"]') ||
      e.parentElement.parentElement;
    return (
      text(
        root.querySelector('[class*="single-value"],[class*="singleValue"]'),
      ) || ""
    );
  }
  function read(e) {
    if (combo(e)) return selected(e);
    if (e.type === "checkbox") return e.checked ? "Yes" : "";
    if (e.type === "radio")
      return (
        controls().find((x) => key(x) === key(e) && x.checked)?.value || ""
      );
    if (e.type === "file") return e.files[0]?.name || "";
    return e.value;
  }
  function check() {
    if (
      !form.isConnected ||
      location.href.split("#")[0] !== url ||
      JSON.stringify(inspect()) !== JSON.stringify(fields)
    )
      throw Error("Page changed");
    for (const [i, f] of fields.entries()) {
      const e = controls().find((x) => key(x) === f.id);
      if (
        f.groupRequired &&
        !fields.some((x, k) => x.group === f.group && packet.values[k])
      )
        throw Error("Missing choice");
      const expected = packet.values[i],
        actual = read(e);
      const equal =
        e.type === "tel"
          ? actual.replace(/[ ()-]/g, "") === expected.replace(/[ ()-]/g, "")
          : actual === expected;
      if (
        (f.required && !actual.trim()) ||
        !equal ||
        !e.checkValidity() ||
        e.getAttribute("aria-invalid") === "true"
      )
        throw Error("Check " + f.label);
    }
  }
  if (action === "read") {
    const values = fields.map((f) =>
      read(controls().find((x) => key(x) === f.id)),
    );
    if (
      fields.some(
        (f, i) =>
          (f.required && !values[i]) ||
          (f.type === "file" && values[i] !== packet.values[i]),
      )
    )
      return null;
    packet.values = values;
    check();
    return values;
  }
  if (action === "fill") {
    for (const [i, f] of fields.entries()) {
      const value = packet.values[i],
        e = controls().find((x) => key(x) === f.id);
      if (!e) continue;
      if (read(e) === value) continue;
      if (f.type === "file") {
        const file = packet.files[i],
          data = new DataTransfer();
        data.items.add(
          new File(
            [Uint8Array.from(atob(file.data), (c) => c.charCodeAt(0))],
            file.name,
            { type: file.type || "application/pdf" },
          ),
        );
        e.files = data.files;
      } else if (combo(e)) {
        // Hosted autocomplete fields require a choice from the employer.
        continue;
      } else if (e.type === "radio") {
        controls()
          .find((x) => key(x) === f.id && x.value === value)
          .click();
        continue;
      } else if (e.type === "checkbox") {
        e.click();
        continue;
      } else
        Object.getOwnPropertyDescriptor(
          Object.getPrototypeOf(e),
          "value",
        ).set.call(e, value);
      for (const name of ["input", "change"])
        e.dispatchEvent(new Event(name, { bubbles: true }));
    }
    await pause(800);
    check();
    return true;
  }
  if (action === "submit") {
    const btn = form.querySelector(
      lever ? "#btn-submit" : "button[type=submit]",
    );
    if (
      !btn ||
      btn.disabled ||
      !btn.getClientRects().length ||
      !/submit application/i.test(text(btn)) ||
      new URL(form.action).origin !== location.origin
    )
      throw Error("No submit");
    // Verify attachments byte for byte before acting on the reviewed draft.
    for (const [i, f] of fields.entries())
      if (packet.files[i]) {
        const e = controls().find((x) => key(x) === f.id),
          file = e.files[0];
        if (!file) return "changed";
        const bytes = new Uint8Array(await file.arrayBuffer()),
          expected = atob(packet.files[i].data);
        if (
          e.files.length !== 1 ||
          bytes.length !== expected.length ||
          bytes.some((b, j) => b !== expected.charCodeAt(j))
        )
          return "changed";
      }
    try {
      check();
    } catch {
      return "changed";
    }
    if (!form.checkValidity()) return "changed";
    btn.click();
    return true;
  }
}

export function receipt(url) {
  const target = new URL(url);
  if (
    location.origin !== target.origin ||
    !location.pathname.startsWith("/" + target.pathname.split("/")[1] + "/") ||
    document.querySelector("form#application-form")
  )
    return "";
  return (
    document.body.innerText
      .split("\n")
      .find((t) =>
        /^(thank you for applying|application submitted|thanks for applying|your application has been (received|submitted))\b/i.test(
          t.trim(),
        ),
      )
      ?.slice(0, 200) || ""
  );
}
