import { useCallback, useEffect, useState } from 'react';
import { adminAPI } from '../api/client';
import { useLanguage } from '../context/LanguageContext';
import { credentialError, openDocument } from '../utils/credentials';
import { formatDate } from '../utils/format';
import { CredentialDetails, CredentialState, credentialTitle } from './CredentialList';
import { Button, ErrorState, useFeedback } from './ui';

const STATUSES = ['pending', 'approved', 'rejected'];

// RouteWise staff: open each uploaded document and approve it, or reject it with a reason the
// provider sees.
const CredentialReviewPanel = () => {
    const { t } = useLanguage();
    const { notify, confirm, prompt } = useFeedback();
    const [status, setStatus] = useState('pending');
    const [documents, setDocuments] = useState(null);
    const [failed, setFailed] = useState(false);
    const [busyId, setBusyId] = useState(null);

    const load = useCallback(async () => {
        try {
            const res = await adminAPI.listCredentials(status);
            setDocuments(res.data.credentials || []);
            setFailed(false);
        } catch (err) {
            console.error('Failed to load documents:', err);
            setFailed(true);
        }
    }, [status]);

    useEffect(() => { load(); }, [load]);

    const act = async (id, action, done) => {
        setBusyId(id);
        try {
            await action();
            if (done) notify.success(done);
        } catch (err) {
            notify.error(credentialError(err, t));
        }
        if (done) await load();
        setBusyId(null);
    };

    const view = (c) => act(c.id, () => openDocument(adminAPI.getCredentialFile, c.id));

    const approve = async (c) => {
        const ok = await confirm(t('credentials.review.approveConfirm'), {
            title: credentialTitle(c, t), confirmLabel: t('credentials.review.approve'),
        });
        if (ok) await act(c.id, () => adminAPI.approveCredential(c.id), t('credentials.review.approved'));
    };

    const reject = async (c) => {
        const reason = await prompt(t('credentials.review.reasonPrompt'), '', { confirmLabel: t('credentials.review.reject') });
        if (reason === null) return;
        if (!reason.trim()) {
            notify.error(t('credentials.errors.reason'));
            return;
        }
        await act(c.id, () => adminAPI.rejectCredential(c.id, reason.trim()), t('credentials.review.rejected'));
    };

    return (
        <section className="mb-8 bg-white rounded-2xl shadow-sm border border-gray-100 p-5" data-testid="credential-review">
            <div className="flex flex-wrap items-end justify-between gap-3">
                <div>
                    <h2 className="text-lg font-semibold text-gray-900">{t('credentials.review.title')}</h2>
                    <p className="text-sm text-gray-600 mt-1">{t('credentials.review.hint')}</p>
                </div>
                <select value={status} onChange={(e) => { setDocuments(null); setStatus(e.target.value); }}
                    aria-label={t('credentials.review.show')}
                    className="h-11 sm:h-10 rounded-xl border border-gray-300 px-2 text-base sm:text-sm bg-white">
                    {STATUSES.map((s) => <option key={s} value={s}>{t(`credentials.review.statuses.${s}`)}</option>)}
                </select>
            </div>
            {failed && <ErrorState onRetry={load} />}
            {!failed && documents?.length === 0 && <p className="mt-4 text-sm text-gray-600">{t('credentials.review.none')}</p>}
            {!failed && documents?.length > 0 && (
                <ul className="mt-4 divide-y divide-gray-100">
                    {documents.map((c) => (
                        <li key={c.id} className="py-4 flex flex-col sm:flex-row sm:items-start gap-3" data-testid={`review-${c.id}`}>
                            <div className="min-w-0 flex-1">
                                <div className="flex flex-wrap items-center gap-2">
                                    <span className="font-semibold text-gray-900 break-words">
                                        <bdi>{c.worker_name || c.organization_name}</bdi>
                                    </span>
                                    <CredentialState state={c.state} />
                                </div>
                                <p className="text-sm text-gray-700 mt-0.5 break-words">
                                    {credentialTitle(c, t)}{c.worker_name && <> · <bdi>{c.organization_name}</bdi></>}
                                </p>
                                <CredentialDetails credential={c} />
                                <p className="text-xs text-gray-600 mt-0.5">{t('credentials.review.uploadedOn', { date: formatDate(c.created_at) })}</p>
                                {c.reject_reason && (
                                    <p className="text-sm text-danger-700 mt-1 break-words">{t('credentials.rejectReason')}: <bdi>{c.reject_reason}</bdi></p>
                                )}
                            </div>
                            <div className="flex flex-wrap gap-2 flex-shrink-0">
                                <Button size="sm" variant="secondary" disabled={busyId !== null} onClick={() => view(c)}>{t('credentials.view')}</Button>
                                {c.status === 'pending' && (
                                    <Button size="sm" variant="success" disabled={busyId !== null} onClick={() => approve(c)}>{t('credentials.review.approve')}</Button>
                                )}
                                {c.status !== 'rejected' && (
                                    <Button size="sm" variant="ghost-danger" disabled={busyId !== null} onClick={() => reject(c)}>
                                        {t(c.status === 'approved' ? 'credentials.review.takeBack' : 'credentials.review.reject')}
                                    </Button>
                                )}
                            </div>
                        </li>
                    ))}
                </ul>
            )}
        </section>
    );
};

export default CredentialReviewPanel;
