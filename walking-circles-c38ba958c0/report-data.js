(() => {
  "use strict";
  // Only nonnegative integer fields enter the report. Labels and copy stay in this template.
  const fragment = new URLSearchParams(location.hash.slice(1));
  function counts(field, length) {
    const entries = fragment.getAll(field);
    if (entries.length !== 1) return null;
    const parts = entries[0].split(",");
    if (parts.length !== length || parts.some(part => !/^(?:0|[1-9]\d{0,5})$/.test(part))) return null;
    return parts.map(Number);
  }
  function count(field) {
    return counts(field, 1)?.[0] ?? null;
  }
  function ratio(field) {
    const pair = counts(field, 2);
    return pair && pair[1] > 0 && pair[0] <= pair[1] ? pair : null;
  }
  function breakdown(field, labels, limit, sumToLimit = false) {
    const values = counts(field, labels.length);
    if (!values || limit === null || values.some(value => value > limit)) return null;
    if (sumToLimit && values.reduce((sum, value) => sum + value, 0) !== limit) return null;
    return labels.map((label, i) => ({ label, value: values[i] }));
  }

  const forms = count("formsReceived");
  const duplicateForms = count("duplicateForms");
  const registrants = forms !== null && duplicateForms !== null && duplicateForms <= forms ? forms - duplicateForms : null;
  const residents = count("residentResponses");
  const peers = count("facilitatorResponses");
  const groupPairs = ["A", "B", "C"].map(group => {
    const pair = counts("attendance" + group, 2);
    return pair && pair[1] <= pair[0] ? { label: "Group " + group, first: pair[0], second: pair[1] } : null;
  });
  const groups = groupPairs.every(Boolean) ? groupPairs : null;
  const totals = groups && groups.reduce((acc, row) => ({
    first: acc.first + row.first, second: acc.second + row.second
  }), { first: 0, second: 0 });
  const returnRate = totals?.first ? Math.round(100 * totals.second / totals.first) : null;
  window.WALK_REPORT = {
    format: {
      title: "How the walks worked",
      description: "Residents met for two free evening walks. Trained peers helped them find someone from another floor to talk to along the way.",
      meeting: "Village CARE, third-floor podium",
      meetTime: "19:25", walkTime: "19:30–20:00",
      walks: [{ label: "Walk 1", route: "Campus loop" }, { label: "Walk 2", route: "Kowloon Tsai Park" }],
      groupStatus: "Groups A, B and C had completed both walks by 21 October. Group D first walked on Tuesday 20 October. Its second walk was scheduled for Friday 23 October.",
      training: "Peer facilitators trained on 25 and 28 September."
    },
    baseline: {
      title: "Who knew someone on another floor?",
      respondents: count("baselineResponses"),
      items: [
        { pair: ratio("ownFloorRatio"), label: "knew at least three people on their own floor" },
        { pair: ratio("otherFloorRatio"), label: "knew at most two people on any other floor" },
        { pair: ratio("mealRatio"), label: "had shared at most one cross-cultural meal in the previous two weeks" }
      ]
    },
    registration: {
      title: "Who signed up", total: registrants, forms, duplicateForms,
      colleges: breakdown("collegeCounts", ["Lo Siu Tong", "College 3", "College 1", "College 4"], registrants, true),
      residency: breakdown("residencyCounts", ["Non-local, Mainland", "Local", "Exchange", "Non-local, international"], registrants, true),
      study: breakdown("studyCounts", ["Year 1", "Undergraduates", "Postgraduates"], registrants),
      gender: breakdown("genderCounts", ["Women", "Men", "Preferred not to say"], registrants, true),
      outreach: breakdown("outreachMentions", ["SAO email", "Posters", "Floor WhatsApp", "A friend"], registrants)
    },
    attendance: {
      title: "Who came back", context: "Attendance covers the groups that had finished both walks by the report date.",
      groups, totals, returnRate, groupD: "Group D’s second walk was still ahead when the team presented these figures."
    },
    outcomes: {
      title: "What residents reported", respondents: residents,
      items: breakdown("residentOutcomes", [
        "were satisfied with the walks", "said the walks helped them feel less lonely",
        "said the walks helped them meet someone from another floor", "would join another walk like this",
        "intended to join more Village CARE events", "planned to invite someone from another floor that month"
      ], residents)
    },
    facilitators: {
      title: "What the facilitators saw", respondents: peers, planned: count("facilitatorsPlanned"),
      applications: count("facilitatorApplications"),
      items: breakdown("facilitatorOutcomes", [
        "felt the workshop prepared them", "would facilitate again", "saw residents from different floors talking"
      ], peers)
    },
    nextSeason: {
      title: "Walking Circles 2.0",
      introduction: "For November 2026 to May 2027, the team proposed changes based on the October walks.",
      items: [
        { title: "Friday attendance", observation: "Friday attendance fell between walks.", change: "Offer Tuesday and Thursday walks. The proposal also mentions stamp collection." },
        { title: "Time to keep talking", observation: "Facilitators felt the walk length was right. Some residents wanted more time.", change: "Offer tea on the podium for 15 minutes after the walk so residents can exchange names." },
        { title: "Changing partners", observation: "Friends tended to stay together.", change: "Ring a bell three times during the walk so residents change partners and meet someone new." }
      ]
    }
  };
})();
