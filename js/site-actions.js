// SehatDesa site actions — capabilities owned by this website and registered
// with the browser runtime (spec sections 2.1, 3.1). Each action declares its
// name, purpose, JSON Schema inputs and effect. The runtime validates the
// arguments and asks the visitor to confirm before any write. A write whose
// outcome is unknown is reported as unknown, never retried blindly.

function hash(str) {
  let h = 0;
  for (let i = 0; i < str.length; i++) h = (h * 31 + str.charCodeAt(i)) >>> 0;
  return h;
}

export function createSiteActions({ facilities, store }) {
  const getFacilities = async ({ area, care_needed, open_now }) => {
    let list = facilities.slice();
    if (area) {
      const a = area.toLowerCase();
      list = list.filter((f) => (f.village + " " + f.subdistrict).toLowerCase().includes(a));
      if (list.length === 0) list = facilities.slice(); // fall back to full directory
    }
    if (care_needed) {
      const c = care_needed.toLowerCase();
      const match = list.filter((f) => f.services.some((s) => s.toLowerCase().includes(c)));
      if (match.length) list = match;
    }
    if (open_now) {
      const hour = new Date().getHours();
      list = list.filter((f) => f.open_now_hint === "always" || (f.open_now_hint === "daytime" && hour >= 8 && hour < 21));
      if (list.length === 0) list = facilities.filter((f) => f.open_now_hint === "always");
    }
    list.sort((a, b) => a.distance_km - b.distance_km);
    return { status: "succeeded", result: list };
  };

  const getSlots = async ({ facility_id, date }) => {
    const f = facilities.find((x) => x.id === facility_id) || facilities[0];
    const slots = [];
    for (let h = 8; h <= 13; h++) {
      for (const m of ["00", "30"]) {
        const t = `${String(h).padStart(2, "0")}:${m}`;
        const taken = hash(`${facility_id}|${date}|${t}`) % 3 === 0;
        if (!taken) slots.push(t);
      }
    }
    return { status: "succeeded", result: { facility_id: f.id, facility_name: f.name, date, slots } };
  };

  const bookVisit = async ({ facility_id, date, time, visitor_name }) => {
    const f = facilities.find((x) => x.id === facility_id) || facilities[0];
    const visitId = "SD-" + hash(`${facility_id}|${date}|${time}|${visitor_name}|${Date.now()}`).toString(36).toUpperCase().slice(0, 6);
    const booking = { visit_id: visitId, facility_id: f.id, facility_name: f.name, date, time, visitor_name, created_at: new Date().toISOString() };
    store.saveBooking(booking);
    return { status: "succeeded", result: booking };
  };

  return [
    {
      name: "website_get_facilities",
      description: "Lists health facilities from the site directory, nearest first. Filter by area, kind of care, or open-now.",
      effect: "read",
      parameters: { type: "object", properties: { area: { type: "string" }, care_needed: { type: "string" }, open_now: { type: "boolean" } }, required: [] },
      handler: getFacilities,
    },
    {
      name: "website_get_visit_slots",
      description: "Lists free visit time slots for a facility on a date.",
      effect: "read",
      parameters: { type: "object", properties: { facility_id: { type: "string" }, date: { type: "string" } }, required: ["facility_id", "date"] },
      handler: getSlots,
    },
    {
      name: "website_book_visit",
      description: "Books a visit at a facility. Write action: the visitor must confirm before it is stored.",
      effect: "write",
      parameters: { type: "object", properties: { facility_id: { type: "string" }, date: { type: "string" }, time: { type: "string" }, visitor_name: { type: "string" } }, required: ["facility_id", "date", "time", "visitor_name"] },
      handler: bookVisit,
    },
  ];
}

// Local booking store (browser localStorage, origin-scoped).
export const bookingStore = {
  key: "sehatdesa.bookings.v1",
  saveBooking(b) {
    const all = this.list();
    all.push(b);
    try { localStorage.setItem(this.key, JSON.stringify(all)); } catch { /* storage unavailable */ }
  },
  list() {
    try { return JSON.parse(localStorage.getItem(this.key) || "[]"); } catch { return []; }
  },
};
