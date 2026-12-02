// GET  /api/applications  (passcode)  -> all applications
// POST /api/applications              -> save a new application (step one), email the team and the applicant
const crypto = require('crypto');
const { send, authed, allApplications, findApplication, saveApplication, sendEmail } = require('../_lib');
const { validateStart, startedEmail, validateApplication, teamEmail, applicantEmail, newRecord } = require('../../shared');

const SITE = process.env.SITE_URL || 'https://buildertrack.voltaeffect.com';

module.exports = async (req, res) => {
  if (req.method === 'GET') {
    if (!authed(req)) return send(res, 401, { error: 'Passcode needed' });
    return send(res, 200, await allApplications());
  }
  if (req.method === 'POST') {
    const a = req.body || {};
    const notifyTo = (process.env.NOTIFY_TO || '').split(',').map(s => s.trim()).filter(Boolean);
    const pick = (o, keys) => Object.fromEntries(keys.filter(k => o[k] !== undefined).map(k => [k, typeof o[k] === 'string' ? o[k].trim().slice(0, 300) : o[k]]));

    // Page form, step one: save name, email and organization right away.
    if (a.stage === 'start') {
      const p1 = validateStart(a);
      if (p1) return send(res, 400, { error: p1 });
      const rec = newRecord(pick(a, ['fullName', 'email', 'organization', 'seat', 'source']), crypto.randomBytes(5).toString('hex'), crypto.randomBytes(6).toString('hex'));
      rec.status = 'started';
      await saveApplication(rec);
      if (notifyTo.length) await sendEmail({ to: notifyTo, subject: `Builder Track: ${rec.answers.fullName} started an application`, text: startedEmail(rec, SITE), replyTo: rec.answers.email }).catch(() => {});
      return send(res, 201, { ok: true, id: rec.id, t: rec.prepToken });
    }

    // Page form, step two: complete the same record.
    if (a.id && a.t) {
      const rec = /^app-[a-f0-9]{10}$/.test(a.id) ? await findApplication(a.id) : null;
      if (!rec || rec.prepToken !== a.t) return send(res, 404, { error: 'We could not find your application. Please start again' });
      const merged = { ...rec.answers, ...pick(a, ['role', 'linkedin', 'years', 'teamSize', 'focus', 'heard', 'payer', 'seat', 'source']), commit: Array.isArray(a.commit) ? a.commit.map(String) : [] };
      const p2 = validateApplication(merged);
      if (p2) return send(res, 400, { error: p2 });
      const first = rec.status === 'started';
      rec.answers = merged; if (first) { rec.status = 'new'; rec.completedAt = new Date().toISOString(); }
      await saveApplication(rec);
      if (first) {
        const jobs = [];
        if (notifyTo.length) jobs.push(sendEmail({ to: notifyTo, subject: `Builder Track application: ${merged.fullName}, ${merged.organization}`, text: teamEmail(rec, SITE), replyTo: merged.email }));
        jobs.push(sendEmail({ to: merged.email, subject: 'Your Builder Track application is in', text: applicantEmail(merged, SITE), replyTo: process.env.REPLY_TO || undefined }));
        await Promise.allSettled(jobs);
      }
      return send(res, 200, { ok: true, id: rec.id });
    }

    const problem = validateApplication(a);
    if (problem) return send(res, 400, { error: problem });

    const rec = newRecord(a, crypto.randomBytes(5).toString('hex'), crypto.randomBytes(6).toString('hex'));
    await saveApplication(rec);
    console.log(`application from ${a.fullName} (${a.organization}) ${rec.id}`);

    const notify = (process.env.NOTIFY_TO || '').split(',').map(s => s.trim()).filter(Boolean);
    const jobs = [];
    if (notify.length) jobs.push(sendEmail({ to: notify, subject: `Builder Track application: ${a.fullName}, ${a.organization}`, text: teamEmail(rec, SITE), replyTo: a.email }));
    jobs.push(sendEmail({ to: a.email, subject: 'Your Builder Track application is in', text: applicantEmail(a, SITE), replyTo: process.env.REPLY_TO || undefined }));
    await Promise.allSettled(jobs);

    return send(res, 201, { ok: true, id: rec.id });
  }
  res.setHeader('Allow', 'GET, POST');
  return send(res, 405, { error: 'Method not allowed' });
};
