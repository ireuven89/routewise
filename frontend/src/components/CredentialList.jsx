import { FiFileText } from 'react-icons/fi';
import { credentialsAPI } from '../api/client';
import { useLanguage } from '../context/LanguageContext';
import { credentialError, formatExpiry, openDocument, stateTone } from '../utils/credentials';
import { serviceTypeLabel } from '../utils/format';
import { Badge, Button, useFeedback } from './ui';

// "Licence · Electrical"
export const credentialTitle = (c, t) => (
    [t(`credentials.kinds.${c.kind}`), serviceTypeLabel(t, c.trade)].filter(Boolean).join(' · ')
);

// "Qualified electrician · No. 12345 · Valid until 01/01/2028"
export const CredentialDetails = ({ credential: c }) => {
    const { t } = useLanguage();
    const parts = [
        c.grade && t(`credentials.grades.${c.grade}`),
        c.number && <>{t('credentials.numberShort')} <bdi>{c.number}</bdi></>,
        c.expires_on ? t('credentials.validUntil', { date: formatExpiry(c.expires_on) }) : t('credentials.noExpiry'),
    ].filter(Boolean);
    return (
        <p className="text-sm text-gray-600 mt-0.5 break-words">
            {parts.map((part, i) => <span key={i}>{i > 0 && ' · '}{part}</span>)}
        </p>
    );
};

export const CredentialState = ({ state }) => {
    const { t } = useLanguage();
    return <Badge tone={stateTone(state)}>{t(`credentials.states.${state}`)}</Badge>;
};

// An organization's own documents, each with its review state.
const CredentialList = ({ credentials, onChanged }) => {
    const { t } = useLanguage();
    const { notify, confirm } = useFeedback();

    const view = async (c) => {
        try {
            await openDocument(credentialsAPI.getFile, c.id);
        } catch (err) {
            notify.error(credentialError(err, t));
        }
    };

    const remove = async (c) => {
        const ok = await confirm(t(c.status === 'approved' ? 'credentials.deleteApprovedConfirm' : 'credentials.deleteConfirm'), {
            title: t('credentials.deleteTitle'), danger: true, confirmLabel: t('credentials.delete'),
        });
        if (!ok) return;
        try {
            await credentialsAPI.delete(c.id);
            notify.success(t('credentials.deleted'));
            await onChanged();
        } catch (err) {
            notify.error(credentialError(err, t));
        }
    };

    return (
        <ul className="divide-y divide-gray-100">
            {credentials.map((c) => (
                <li key={c.id} className="py-3 first:pt-0 last:pb-0" data-testid={`credential-${c.id}`}>
                    <div className="flex items-start gap-3">
                        <FiFileText className="w-5 h-5 mt-0.5 text-gray-500 flex-shrink-0" aria-hidden="true" />
                        <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                                <span className="text-sm font-semibold text-gray-900">{credentialTitle(c, t)}</span>
                                <CredentialState state={c.state} />
                            </div>
                            <CredentialDetails credential={c} />
                            {c.state === 'rejected' && c.reject_reason && (
                                <p className="text-sm text-danger-700 mt-1 break-words">
                                    {t('credentials.rejectReason')}: <bdi>{c.reject_reason}</bdi>
                                </p>
                            )}
                            <div className="flex gap-1 mt-1 -ms-3">
                                <Button size="sm" variant="ghost" onClick={() => view(c)}>{t('credentials.view')}</Button>
                                <Button size="sm" variant="ghost-danger" onClick={() => remove(c)}>{t('credentials.delete')}</Button>
                            </div>
                        </div>
                    </div>
                </li>
            ))}
        </ul>
    );
};

export default CredentialList;
