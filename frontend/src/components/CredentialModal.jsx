import { useState } from 'react';
import { format } from 'date-fns';
import { credentialsAPI } from '../api/client';
import { useLanguage } from '../context/LanguageContext';
import { ACCEPTED_FILES, ELECTRICIAN_GRADES, MAX_FILE_MB, TRADES, WORKER_KINDS, credentialError } from '../utils/credentials';
import { serviceTypeLabel } from '../utils/format';
import { Alert, Button, Field, Input, Modal, Select, useFeedback } from './ui';

// Uploads one document: a technician's when `worker` is given, else the business's insurance.
const CredentialModal = ({ worker, defaultTrade, onSaved, onClose }) => {
    const { t } = useLanguage();
    const { notify } = useFeedback();
    const insurance = !worker;
    const [form, setForm] = useState({
        kind: insurance ? 'insurance' : 'license',
        trade: TRADES.includes(defaultTrade) ? defaultTrade : TRADES[0],
        grade: '',
        number: '',
        expires_on: '',
    });
    const [file, setFile] = useState(null);
    const [errors, setErrors] = useState({});
    const [failed, setFailed] = useState('');
    const [saving, setSaving] = useState(false);

    const needsGrade = form.kind === 'license' && form.trade === 'electrical';
    const set = (name) => (e) => {
        setForm((f) => ({ ...f, [name]: e.target.value }));
        setErrors(({ [name]: _, ...rest }) => rest);
    };

    const validate = () => {
        const next = {};
        if (needsGrade && !form.grade) next.grade = 'grade';
        if (form.kind === 'license' && !form.number.trim()) next.number = 'number';
        if (insurance && !form.expires_on) next.expires_on = 'expires_on';
        if (form.expires_on && form.expires_on < format(new Date(), 'yyyy-MM-dd')) next.expires_on = 'expired';
        if (!file) next.file = 'file';
        else if (file.size > MAX_FILE_MB * 1024 * 1024) next.file = 'file_size';
        return next;
    };

    const handleSubmit = async (e) => {
        e.preventDefault();
        const next = validate();
        setErrors(next);
        setFailed('');
        if (Object.keys(next).length) return;

        const data = new FormData();
        data.append('kind', form.kind);
        data.append('number', form.number.trim());
        data.append('expires_on', form.expires_on);
        if (worker) {
            data.append('worker_id', worker.id);
            data.append('trade', form.trade);
            if (needsGrade) data.append('grade', form.grade);
        }
        data.append('file', file);

        setSaving(true);
        try {
            await credentialsAPI.upload(data);
        } catch (err) {
            setFailed(credentialError(err, t));
            setSaving(false);
            return;
        }
        notify.success(t('credentials.uploaded'));
        onSaved();
    };

    const errorText = (name) => (errors[name] ? t(`credentials.errors.${errors[name]}`) : undefined);

    return (
        <Modal
            title={t(insurance ? 'credentials.addInsurance' : 'credentials.add')}
            subtitle={worker?.name}
            onClose={onClose}
            closeLabel={t('common.close')}
            onSubmit={handleSubmit}
            footer={(
                <>
                    <Button variant="secondary" onClick={onClose}>{t('common.cancel')}</Button>
                    <Button type="submit" loading={saving}>{t('credentials.submit')}</Button>
                </>
            )}
        >
            <div className="space-y-4">
                {failed && <Alert>{failed}</Alert>}
                {!insurance && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <Field label={t('credentials.kind')}>
                            <Select value={form.kind} onChange={set('kind')}>
                                {WORKER_KINDS.map((k) => <option key={k} value={k}>{t(`credentials.kinds.${k}`)}</option>)}
                            </Select>
                        </Field>
                        <Field label={t('credentials.trade')}>
                            <Select value={form.trade} onChange={set('trade')}>
                                {TRADES.map((k) => <option key={k} value={k}>{serviceTypeLabel(t, k)}</option>)}
                            </Select>
                        </Field>
                    </div>
                )}
                {needsGrade && (
                    <Field label={t('credentials.grade')} required error={errorText('grade')}>
                        <Select value={form.grade} onChange={set('grade')}>
                            <option value="">{t('credentials.chooseGrade')}</option>
                            {ELECTRICIAN_GRADES.map((g) => <option key={g} value={g}>{t(`credentials.grades.${g}`)}</option>)}
                        </Select>
                    </Field>
                )}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <Field label={t(insurance ? 'credentials.policyNumber' : 'credentials.number')}
                        required={form.kind === 'license'} error={errorText('number')}>
                        <Input value={form.number} onChange={set('number')} maxLength={100} dir="ltr" />
                    </Field>
                    <Field label={t('credentials.expiresOn')} required={insurance} error={errorText('expires_on')}
                        hint={insurance ? undefined : t('credentials.expiresHint')}>
                        <Input type="date" value={form.expires_on} onChange={set('expires_on')} />
                    </Field>
                </div>
                <Field label={t('credentials.file')} required error={errorText('file')} hint={t('credentials.fileHint', { mb: MAX_FILE_MB })}>
                    <Input type="file" accept={ACCEPTED_FILES} className="py-2"
                        onChange={(e) => { setFile(e.target.files?.[0] || null); setErrors(({ file: _, ...rest }) => rest); }} />
                </Field>
                <p className="text-sm text-gray-600">{t('credentials.privacy')}</p>
            </div>
        </Modal>
    );
};

export default CredentialModal;
