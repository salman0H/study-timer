import { update } from './store';
import { ensureSubject } from './planner';
import { setSubject } from './engine';
import { t } from './i18n';
import { ask, h } from './ui';
import { validateSubjectForm, type SubjectFormValues } from './validation';

/**
 * Opens the Add Subject / Extracurricular Activity modal.
 * Selecting "Extracurricular" hides the academic "Subject name" field and switches
 * to a dedicated activity/book form with typed schema validation.
 */
export async function openAddSubjectDialog(): Promise<string | null> {
  const categorySel = h(
    'select',
    { name: 'category', 'aria-label': t('category') },
    h('option', { value: 'study' }, t('categoryStudy')),
    h('option', { value: 'extra' }, t('categoryExtra')),
  ) as HTMLSelectElement;

  const nameInput = h('input', {
    name: 'name',
    placeholder: t('subjectPh'),
    maxlength: '60',
    required: true,
    autocomplete: 'off',
  }) as HTMLInputElement;
  const nameErr = h('span', { class: 'field-error', hidden: true });
  const studyNameField = h('label', { class: 'field' }, h('span', {}, t('subject')), nameInput, nameErr);

  const bookInput = h('input', {
    name: 'defaultBookTitle',
    type: 'text',
    maxlength: '60',
    placeholder: t('extraTitlePh'),
    autocomplete: 'off',
  }) as HTMLInputElement;
  const extraNameErr = h('span', { class: 'field-error', hidden: true });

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
    h('label', { class: 'field' }, h('span', {}, t('extraTitleLabel')), bookInput, extraNameErr),
    h('label', { class: 'field' }, h('span', {}, t('totalPagesLabel')), pagesInput, pagesErr),
    h('label', { class: 'field' }, h('span', {}, t('activityNoteLabel')), noteInput),
  );

  const syncExtra = () => {
    const isExtra = categorySel.value === 'extra';
    studyNameField.hidden = isExtra;
    extraFields.hidden = !isExtra;
    nameErr.hidden = true;
    extraNameErr.hidden = true;
    if (!isExtra) pagesErr.hidden = true;
    const titleEl = document.querySelector<HTMLElement>('#app-dialog .dialog-title');
    if (titleEl) titleEl.textContent = isExtra ? t('addExtraActivity') : t('addSubject');
  };
  categorySel.addEventListener('change', syncExtra);

  const body = h(
    'div',
    { class: 'stack-sm' },
    h('label', { class: 'field' }, h('span', {}, t('category')), categorySel),
    studyNameField,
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
      const isExtra = categorySel.value === 'extra';
      const activeName = isExtra ? bookInput.value : nameInput.value;
      const res = validateSubjectForm({
        name: activeName,
        category: categorySel.value,
        defaultBookTitle: isExtra ? bookInput.value : undefined,
        totalPages: pagesInput.value,
        activityNote: noteInput.value,
      });
      nameErr.hidden = true;
      extraNameErr.hidden = true;
      pagesErr.hidden = true;
      if (!res.ok) {
        if (res.errors.name) {
          const targetErr = isExtra ? extraNameErr : nameErr;
          targetErr.textContent = t(res.errors.name);
          targetErr.hidden = false;
          (isExtra ? bookInput : nameInput).focus();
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
