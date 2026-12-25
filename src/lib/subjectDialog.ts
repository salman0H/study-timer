import { update } from './store';
import { ensureSubject } from './planner';
import { setSubject } from './engine';
import { t } from './i18n';
import { ask, h } from './ui';
import { validateSubjectForm, type SubjectFormValues } from './validation';

/**
 * Opens the Add Subject / Extracurricular Activity modal.
 * Selecting "Extracurricular" dynamically reveals book & activity fields inside the same dialog
 * with typed schema validation before closing.
 */
export async function openAddSubjectDialog(): Promise<string | null> {
  const nameInput = h('input', {
    name: 'name',
    placeholder: t('subjectPh'),
    maxlength: '60',
    required: true,
    autocomplete: 'off',
  }) as HTMLInputElement;
  const nameErr = h('span', { class: 'field-error', hidden: true });

  const categorySel = h(
    'select',
    { name: 'category', 'aria-label': t('category') },
    h('option', { value: 'study' }, t('categoryStudy')),
    h('option', { value: 'extra' }, t('categoryExtra')),
  ) as HTMLSelectElement;

  const bookInput = h('input', {
    name: 'defaultBookTitle',
    type: 'text',
    maxlength: '140',
    placeholder: t('bookTitlePh'),
    autocomplete: 'off',
  }) as HTMLInputElement;

  const pagesInput = h('input', {
    name: 'totalPages',
    type: 'text',
    inputmode: 'numeric',
    maxlength: '6',
    placeholder: t('totalPagesPh'),
    autocomplete: 'off',
  }) as HTMLInputElement;
  const pagesErr = h('span', { class: 'field-error', hidden: true });

  const noteInput = h('textarea', {
    name: 'activityNote',
    rows: '2',
    maxlength: '300',
    placeholder: t('activityNotePh'),
  }) as HTMLTextAreaElement;

  const extraFields = h(
    'div',
    { class: 'extra-form-section stack-sm', hidden: true },
    h('label', { class: 'field' }, h('span', {}, t('bookTitleLabel')), bookInput),
    h('label', { class: 'field' }, h('span', {}, t('totalPagesLabel')), pagesInput, pagesErr),
    h('label', { class: 'field' }, h('span', {}, t('activityNoteLabel')), noteInput),
  );

  const syncExtra = () => {
    const isExtra = categorySel.value === 'extra';
    extraFields.hidden = !isExtra;
    if (!isExtra) pagesErr.hidden = true;
  };
  categorySel.addEventListener('change', syncExtra);

  const body = h(
    'div',
    { class: 'stack-sm' },
    h('label', { class: 'field' }, h('span', {}, t('subject')), nameInput, nameErr),
    h('label', { class: 'field' }, h('span', {}, t('category')), categorySel),
    extraFields,
  );

  let validated: SubjectFormValues | null = null;

  const { action } = await ask({
    title: t('addSubject'),
    body,
    actions: [
      { id: 'cancel', label: t('cancel') },
      { id: 'ok', label: t('add'), variant: 'primary' },
    ],
    beforeClose: (act) => {
      if (act !== 'ok') return true;
      const res = validateSubjectForm({
        name: nameInput.value,
        category: categorySel.value,
        defaultBookTitle: bookInput.value,
        totalPages: pagesInput.value,
        activityNote: noteInput.value,
      });
      nameErr.hidden = !res.ok && !res.errors.name ? true : res.ok;
      pagesErr.hidden = !res.ok && !res.errors.totalPages ? true : res.ok;
      if (!res.ok) {
        if (res.errors.name) {
          nameErr.textContent = t(res.errors.name);
          nameErr.hidden = false;
          nameInput.focus();
        }
        if (res.errors.totalPages) {
          pagesErr.textContent = t(res.errors.totalPages);
          pagesErr.hidden = false;
          if (!res.errors.name) pagesInput.focus();
        }
        return false;
      }
      validated = res.data;
      return true;
    },
  });

  if (action !== 'ok' || !validated) return null;
  const v = validated as SubjectFormValues;
  let id = '';
  update((d) => {
    id = ensureSubject(d, v.name, v.category, {
      ...(v.defaultBookTitle ? { defaultBookTitle: v.defaultBookTitle } : {}),
      ...(v.totalPages !== undefined ? { totalPages: v.totalPages } : {}),
      ...(v.activityNote ? { activityNote: v.activityNote } : {}),
    });
  });
  setSubject(id);
  return id;
}
