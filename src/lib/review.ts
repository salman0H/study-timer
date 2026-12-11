/** Shared plan form (add + reschedule) and the overdue review flow. */
import type { Plan } from './types';
import { formatJ, hhmm, jToDate, parseJ, toJ, addDays } from './jalali';
import { dur, jfmt, t, time } from './i18n';
import { getData } from './store';
import { loggedBetween, overdue, reschedule, setStatus } from './planner';
import { ask, h, toast } from './ui';

export function planFields(start: Date, end: Date, withSubject = false) {
  const today = new Date();
  const quick = (label: string, d: Date) => {
    const b = h('button', { type: 'button', class: 'chip' }, label);
    b.onclick = () => ((b.closest('.plan-fields')!.querySelector('[name=date]') as HTMLInputElement).value = formatJ(toJ(d)));
    return b;
  };
  const subjects = getData().subjects.filter((s) => !s.archived);
  return h(
    'div',
    { class: 'plan-fields' },
    withSubject
      ? h(
          'label',
          { class: 'field' },
          h('span', {}, t('subject')),
          h('input', { name: 'subject', list: 'subject-list', required: true, placeholder: t('subjectPh'), autocomplete: 'off' }),
          h('datalist', { id: 'subject-list' }, ...subjects.map((s) => h('option', { value: s.name }))),
        )
      : null,
    withSubject ? h('label', { class: 'field' }, h('span', {}, t('title')), h('input', { name: 'title', placeholder: t('titlePh'), maxlength: '120' })) : null,
    h(
      'label',
      { class: 'field' },
      h('span', {}, t('date')),
      h('input', { name: 'date', value: formatJ(toJ(start)), inputmode: 'numeric', dir: 'ltr', placeholder: '1405/09/21', required: true }),
    ),
    h('div', { class: 'chips' }, quick(t('today'), today), quick(t('tomorrow'), addDays(today, 1))),
    h(
      'div',
      { class: 'row' },
      h('label', { class: 'field' }, h('span', {}, t('from')), h('input', { name: 'start', type: 'time', value: hhmm(start), required: true })),
      h('label', { class: 'field' }, h('span', {}, t('to')), h('input', { name: 'end', type: 'time', value: hhmm(end), required: true })),
    ),
  );
}

/** Reads the fields; end before start means the plan runs past midnight. */
export function readPlanFields(root: ParentNode) {
  const val = (n: string) => (root.querySelector(`[name=${n}]`) as HTMLInputElement | null)?.value.trim() ?? '';
  const j = parseJ(val('date'));
  if (!j || !val('start') || !val('end')) return null;
  const start = jToDate(j, val('start')).getTime();
  let end = jToDate(j, val('end')).getTime();
  if (end <= start) end += 86_400_000;
  return { subject: val('subject'), title: val('title'), start, end };
}

export async function reviewPlan(p: Plan) {
  const d = getData();
  const subject = d.subjects.find((s) => s.id === p.subjectId)?.name ?? '';
  const logged = loggedBetween(d, p.subjectId, p.start, p.end);
  const when = `${jfmt(p.start, { weekday: 'long', day: 'numeric', month: 'long' })} · ${time(p.start)}–${time(p.end)}`;
  const { action } = await ask({
    title: t('reviewTitle'),
    body: h(
      'div',
      { class: 'stack' },
      h('strong', {}, [subject, p.title].filter(Boolean).join(' — ')),
      h('span', { class: 'muted' }, when),
      h('span', { class: 'muted' }, t('reviewLogged', { t: dur(logged) })),
    ),
    actions: [
      { id: 'missed', label: t('missed') },
      { id: 'partial', label: t('partial') },
      { id: 'done', label: t('done'), variant: 'primary' },
    ],
  });
  if (!action) return false;
  if (action !== 'missed') {
    setStatus(p.id, action);
    return true;
  }
  const len = p.end - p.start;
  const next = new Date(Math.max(Date.now(), p.start + 86_400_000));
  next.setHours(new Date(p.start).getHours(), new Date(p.start).getMinutes(), 0, 0);
  const res = await ask({
    title: t('reschedule'),
    body: planFields(next, new Date(next.getTime() + len)),
    actions: [
      { id: 'drop', label: t('drop'), variant: 'danger' },
      { id: 'later', label: t('missed') },
      { id: 'save', label: t('reschedule'), variant: 'primary' },
    ],
  });
  if (res.action === 'save') {
    const f = readPlanFields(res.root);
    if (f) reschedule(p.id, f.start, f.end);
    else {
      toast(t('invalidPlan'));
      setStatus(p.id, 'missed');
    }
  } else setStatus(p.id, res.action === 'drop' ? 'dropped' : 'missed');
  return true;
}

let reviewing = false;
/** Walks through every overdue plan one by one (never two dialogs at once). */
export async function reviewOverdue() {
  if (reviewing || document.querySelector<HTMLDialogElement>('#app-dialog')?.open) return;
  reviewing = true;
  try {
    for (const p of overdue()) if (!(await reviewPlan(p))) break;
  } finally {
    reviewing = false;
  }
}
