// Runs in Chrome's isolated world. No data is passed to the form during inspection.
export async function employer(url, action, packet) {
  if (location.href.split("#")[0] !== url) throw Error("Different job page");
  const pause = (ms) => new Promise((r) => setTimeout(r, ms));
  const form = document.querySelector("form#application-form");
  if (!form) return null;
  const lever = location.hostname === "jobs.lever.co";
  const text = (node) => node?.textContent.replace(/\s+/g, " ").trim();
  const liveControls = () =>
    Array.from(form.querySelectorAll("input,textarea,select")).filter(
      (e) =>
        !e.disabled &&
        e.type !== "hidden" &&
        e.getAttribute("aria-hidden") !== "true" &&
        (e.name || e.id) &&
        !/captcha|turnstile/i.test(e.name || e.id) &&
        (e.type === "file" || e.getClientRects().length),
    );
  // Greenhouse replaces the input with a progress bar and then a filename.
  // Keep the original File in this extension's isolated world only. Never
  // trust a matching filename from a different upload or a reloaded page.
  const uploads = (globalThis.__applyPilotUploads ??= new WeakMap());
  function controls() {
    const result = liveControls();
    if (lever || !packet || action === "inspect") return result;
    for (const [i, f] of packet.fields.entries()) {
      if (f.type !== "file" || result.some((e) => e.id === f.id)) continue;
      const group = document
        .getElementById("upload-label-" + f.id)
        ?.closest(".file-upload");
      if (!group || !form.contains(group)) continue;
      const record = uploads.get(group),
        node = group.querySelector(".file-upload__filename");
      if (
        record &&
        node &&
        record.node === node &&
        text(node) === record.input.files[0]?.name &&
        !group.querySelector('[role="progressbar"]') &&
        group.getAttribute("aria-invalid") !== "true" &&
        group.getAttribute("aria-required") === String(f.required)
      )
        result.splice(i, 0, record.input);
    }
    return result;
  }
  const grouped = (e) =>
    lever && e.type === "checkbox" && e.closest('[data-qa="checkboxes"]');
  const key = (e) =>
    grouped(e)
      ? JSON.stringify([e.name, e.value])
      : lever
        ? e.name
        : e.id || e.name;
  const combo = (e) => e.getAttribute("role") === "combobox";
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
        (e.type === "file" &&
          (e.closest(".file-upload")?.getAttribute("aria-required") ===
            "true" ||
            !!e.closest(".file-upload")?.querySelector(".required") ||
            (!e.isConnected &&
              packet?.fields.find((f) => f.id === id)?.required))) ||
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
  if (action === "audit" && !lever) {
    for (const [i, f] of packet.fields.entries()) {
      if (
        f.type === "file" &&
        !fields.some((x) => x.id === f.id) &&
        document.getElementById("upload-label-" + f.id)?.closest(".file-upload")
      )
        fields.splice(i, 0, f);
    }
  }
  if (signature(fields) !== signature(packet.fields)) {
    if (action === "submit") return "changed";
    throw Error("Questions changed");
  }
  function selected(e) {
    const root =
      e.closest('[class*="__control"],[class*="-control"]') ||
      e.parentElement.parentElement;
    const single = root.querySelector(
      '[class*="single-value"],[class*="singleValue"]',
    );
    if (
      e.id === "country" &&
      text(single) === "+1" &&
      single.querySelector(".iti__us")
    )
      return "United States +1";
    return (
      text(single) ||
      Array.from(
        root.querySelectorAll(".select__multi-value__label"),
        text,
      ).join(", ")
    );
  }
  async function guide() {
    const choices = fields.filter(
      (f, i) => f.type === "combo" && packet.values[i],
    );
    if (!choices.length || location.hostname !== "job-boards.greenhouse.io")
      return;
    const note = document.createElement("aside");
    note.setAttribute("role", "status");
    note.style.cssText =
      "position:fixed;top:12px;right:16px;z-index:2147483647;background:#11294a;color:white;padding:16px;border-radius:10px;font:16px/1.5 system-ui;max-width:410px;box-shadow:0 3px 15px #0003";
    const msg = document.createElement("div"),
      stop = document.createElement("button");
    stop.type = "button";
    stop.textContent = "Stop guided fill";
    stop.style.cssText =
      "color:white;background:transparent;border:1px solid white;border-radius:5px;margin-top:8px;padding:5px";
    let stopped = false;
    stop.onclick = () => {
      stopped = true;
      note.remove();
    };
    note.append(msg, stop);
    document.body.append(note);
    try {
      for (const [i, f] of choices.entries()) {
        const e = document.getElementById(f.id),
          value = packet.values[fields.indexOf(f)];
        if (
          !note.isConnected ||
          !form.contains(e) ||
          location.href.split("#")[0] !== url
        )
          return;
        if (selected(e)) continue;
        const city = e.id === "candidate-location";
        msg.textContent =
          "Apply Pilot · " +
          (i + 1) +
          " of " +
          choices.length +
          " · " +
          value +
          " — " +
          (city ? "Type " + value.split(",")[0] : "Press ↓ to open this menu") +
          ". Only an exact match will be selected.";
        e.scrollIntoView({ block: "center", behavior: "instant" });
        e.focus({ preventScroll: true });
        const end = Date.now() + 60000;
        while (
          note.isConnected &&
          e.isConnected &&
          document.activeElement === e &&
          !selected(e)
        ) {
          if (
            Date.now() > end ||
            document.hidden ||
            location.href.split("#")[0] !== url
          )
            return;
          const list = document.getElementById(e.getAttribute("aria-controls"));
          if (list && e.getAttribute("aria-expanded") === "true") {
            const matches = Array.from(
              list.querySelectorAll('[role="option"]'),
            ).filter(
              (o) =>
                o.getClientRects().length &&
                o.getAttribute("aria-disabled") !== "true" &&
                text(o) === value,
            );
            if (matches.length === 1) {
              if (signature(inspect()) !== signature(packet.fields)) return;
              matches[0].click();
              await pause(220);
              if (selected(e) !== value) return;
              break;
            }
            if (!city && list.querySelector('[role="option"]')) return;
          }
          await pause(80);
        }
        if (selected(e) !== value) return;
      }
    } finally {
      note.remove();
      if (stopped) throw Error("Guided fill stopped");
    }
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
  const same = (e, a, b) =>
    e.type === "tel"
      ? a.replace(/[ ()-]/g, "") === b.replace(/[ ()-]/g, "")
      : a === b;
  if (action === "audit")
    return fields.map((f, i) => {
      const e = controls().find((x) => key(x) === f.id);
      if (!e) {
        const group = document
          .getElementById("upload-label-" + f.id)
          ?.closest(".file-upload");
        const bar = group?.querySelector('[role="progressbar"]');
        return {
          ok: false,
          actual: bar
            ? "Uploading · " + bar.getAttribute("aria-valuenow") + "%"
            : group?.innerText || "Check on employer form",
        };
      }
      const actual = read(e);
      return {
        actual,
        ok:
          (!f.required || !!actual.trim()) &&
          same(e, actual, packet.values[i]) &&
          e.validity.valid &&
          e.getAttribute("aria-invalid") !== "true",
      };
    });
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
      const equal = same(e, actual, expected);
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
    await guide();
    if (
      signature(inspect()) !== signature(packet.fields) ||
      location.href.split("#")[0] !== url
    )
      throw Error("Page changed");
    const pending = [];
    for (const [i, f] of fields.entries()) {
      const value = packet.values[i],
        e = controls().find((x) => key(x) === f.id);
      if (!e) continue;
      if (
        read(e) === value ||
        (!value && ["file", "checkbox"].includes(e.type))
      )
        continue;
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
        const group = e.closest(".file-upload");
        if (!lever && group && !group.querySelector(".file-upload__filename")) {
          const record = { input: e, node: null };
          uploads.set(group, record);
          pending.push({ group, record });
        }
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
    const deadline = Date.now() + 20000;
    while (pending.length && Date.now() < deadline) {
      for (const { group, record } of pending) {
        if (!record.node)
          record.node = group.querySelector(".file-upload__filename");
      }
      if (
        pending.every(({ record }) => record.node || record.input.isConnected)
      )
        break;
      await pause(180);
    }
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
          file = e?.files[0];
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
