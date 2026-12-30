/**
 * Overdue Check-in & Ghosting Prevention Engine
 * Z Coaching Platform - Operations & Client Retention
 *
 * Deterministically detects active clients who missed their scheduled weekly check-in (>72h grace),
 * and generates courteous, high-converting Egyptian WhatsApp nudge messages.
 * Zero emojis, strictly Arabic RTL clinical directives.
 */

export const CHECKIN_CYCLE_DAYS = 7;
// P1-B10: ONE lateness clock — 72 hours, matching the schedule service's
// SUBMISSION_WINDOW_HOURS (72), so a client inside the submission window
// is never "overdue" here and "on time" there.
export const CHECKIN_GRACE_HOURS = 72; // 3 days grace period
export const OVERDUE_THRESHOLD_DAYS = 10; // 7 days cycle + 3 days grace

/**
 * How often this client is asked to check in. The packages differ on purpose: MAX is reviewed every
 * week, ELITE every fortnight (steadier readings, less noise from daily water shifts). Reading the
 * cadence from the client's package is what stops an ELITE client who is perfectly on schedule from
 * being chased as if they had disappeared.
 */
export const CHECKIN_CYCLE_DAYS_BY_TIER = Object.freeze({ MAX: 7, ELITE: 14 });

export function resolveCheckinCycleDays(client = {}) {
  // The server sends the cadence of the client's package, which the coach can edit.
  const fromPackage = Number(client.checkin_interval_days);
  if (fromPackage >= 1 && fromPackage <= 60) return fromPackage;
  const raw = String(client.subscription_package || client.package || client.tier || '').toUpperCase();
  // An unknown or empty package reads as ELITE, as everywhere else.
  return raw.includes('MAX') ? CHECKIN_CYCLE_DAYS_BY_TIER.MAX : CHECKIN_CYCLE_DAYS_BY_TIER.ELITE;
}

/**
 * Evaluates whether an individual client is overdue for their weekly check-in.
 */
export function evaluateClientCheckinOverdue(client = {}, now = new Date()) {
  const status = String(client.status || client.subscription_status || '').toUpperCase();
  const isActive = status === 'ACTIVE' || status === 'EXPIRING_SOON' || status === 'ACTIVE_VIP';

  if (!isActive) {
    return {
      isOverdue: false,
      daysElapsed: 0,
      daysOverdue: 0,
      urgency: 'NONE',
      reason: 'CLIENT_NOT_ACTIVE'
    };
  }

  const nowDate = new Date(now);
  const nowTime = nowDate.getTime();
  const checkins = Array.isArray(client.checkinSubmissions) ? client.checkinSubmissions : [];
  
  let referenceDate = null;
  let isFirstCheckin = false;

  // P1-B10: the reference is the latest APPROVED or AUTO_APPLIED check-in,
  // not the latest submission of any status. A PENDING submission is not
  // evidence of compliance: the old code treated a 5-day-old pending
  // submission as proof the client checked in, hiding a client who is
  // actually 20 days overdue. With no approved check-in yet, fall back to
  // the subscription start (first-checkin case), as before.
  const approvedCheckins = checkins.filter((c) => {
    const s = String(c.status || c.analysis_status || "").toUpperCase();
    return s === "APPROVED" || s === "AUTO_APPLIED";
  });
  if (approvedCheckins.length > 0) {
    // Find most recent approved checkin
    const sorted = [...approvedCheckins].sort((a, b) => {
      const timeB = new Date(b.created_at || b.createdAt || b.submitted_at || 0).getTime();
      const timeA = new Date(a.created_at || a.createdAt || a.submitted_at || 0).getTime();
      return timeB - timeA;
    });
    const latest = sorted[0];
    referenceDate = new Date(latest.created_at || latest.createdAt || latest.submitted_at || 0);
  } else if (client.subscription_start_date) {
    referenceDate = new Date(client.subscription_start_date);
    isFirstCheckin = true;
  } else if (client.created_at || client.createdAt) {
    referenceDate = new Date(client.created_at || client.createdAt);
    isFirstCheckin = true;
  }

  if (!referenceDate || isNaN(referenceDate.getTime())) {
    return {
      isOverdue: false,
      daysElapsed: 0,
      daysOverdue: 0,
      urgency: 'NONE',
      reason: 'NO_VALID_REFERENCE_DATE'
    };
  }

  const diffMs = nowTime - referenceDate.getTime();
  const daysElapsed = Math.max(0, Math.floor(diffMs / (1000 * 3600 * 24)));

  // The client is late only against their own package's cadence, plus the three days of grace.
  const cycleDays = resolveCheckinCycleDays(client);
  const overdueThresholdDays = cycleDays + Math.round(CHECKIN_GRACE_HOURS / 24);
  const isOverdue = daysElapsed >= overdueThresholdDays;
  const daysOverdue = isOverdue ? (daysElapsed - cycleDays) : 0;

  let urgency = 'NONE';
  if (isOverdue) {
    if (daysOverdue >= 7) urgency = 'CRITICAL'; // 14+ days total, high ghosting risk
    else if (daysOverdue >= 4) urgency = 'HIGH';
    else urgency = 'MODERATE';
  }

  return {
    isOverdue,
    daysElapsed,
    daysOverdue,
    isFirstCheckin,
    referenceDate: referenceDate.toISOString(),
    urgency,
    reason: isOverdue ? 'MISSED_CHECKIN_CYCLE' : 'ON_SCHEDULE'
  };
}

/**
 * Filters and ranks all overdue clients from a list of clients.
 */
export function filterOverdueClients(clients = [], now = new Date()) {
  if (!Array.isArray(clients)) return [];

  const results = [];
  for (const client of clients) {
    const audit = evaluateClientCheckinOverdue(client, now);
    if (audit.isOverdue) {
      results.push({
        client,
        ...audit
      });
    }
  }

  // Sort by highest days overdue (most urgent first)
  return results.sort((a, b) => b.daysOverdue - a.daysOverdue);
}

/**
 * Generates an Egyptian WhatsApp nudge message for the overdue client.
 */
export function generateOverdueWhatsAppNudge(client = {}, origin = '') {
  const rawName = client.full_name || client.name || client.user?.full_name || '';
  const cleanName = rawName.replace(/مشترك #\d+/g, '').trim();
  const greeting = cleanName ? `صباح الفل يا ${cleanName}، ` : 'صباح الفل يا بطل، ';

  const rawCode = client.client_code || client.user?.client_code || client.id || '';
  const cleanCode = String(rawCode).replace(/^client[-_]?/i, '').replace('#', '');
  const baseUrl = origin ? origin.replace(/\/+$/, '') : '';
  const checkinUrl = cleanCode ? `${baseUrl}/checkin?code=${cleanCode}` : `${baseUrl}/checkin`;

  return `${greeting}حبينا نطمن عليك! مستنيين شيك إنك وصورك الأسبوعية عشان نراجع التطور في الميزان ومحيطات الجسم ونحدث خطتك للأسبوع الجديد.\n\nرابط تسجيل الشيك إن في دقيقة:\n${checkinUrl}`;
}
