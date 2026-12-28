import { useState } from 'react';
import { FiChevronDown, FiFileText } from 'react-icons/fi';
import { useLanguage } from '../context/LanguageContext';
import CredentialList from './CredentialList';
import CredentialModal from './CredentialModal';
import { Badge, Button } from './ui';
import cx from './ui/cx';
import { stateTone } from '../utils/credentials';

// What the owner should notice first on a closed row.
const PRIORITY = ['expired', 'rejected', 'expiring', 'pending', 'valid'];

// A replaced document no longer needs attention: once a valid one of the same kind and trade
// exists, older expired / rejected / expiring ones don't raise a flag.
export const summaryState = (credentials) => {
    const valid = credentials.filter((c) => c.state === 'valid');
    const current = credentials.filter((c) => c.state === 'valid' || c.state === 'pending'
        || !valid.some((v) => v.kind === c.kind && v.trade === c.trade));
    return PRIORITY.find((state) => current.some((c) => c.state === state));
};

// A technician's licences and certificates, folded under their row.
const WorkerCredentials = ({ worker, credentials, defaultTrade, onChanged }) => {
    const { t } = useLanguage();
    const [open, setOpen] = useState(false);
    const [adding, setAdding] = useState(false);
    const state = summaryState(credentials);

    return (
        <div className="basis-full mt-1 sm:ps-14">
            <button type="button" aria-expanded={open} onClick={() => setOpen((o) => !o)}
                className="inline-flex items-center gap-2 min-h-[44px] sm:min-h-0 py-1 text-sm font-medium text-brand rounded-lg focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500">
                <FiFileText className="w-4 h-4 flex-shrink-0" aria-hidden="true" />
                {t('credentials.title')} ({credentials.length})
                {state && <Badge tone={stateTone(state)}>{t(`credentials.states.${state}`)}</Badge>}
                <FiChevronDown className={cx('w-4 h-4 flex-shrink-0 transition-transform', open && 'rotate-180')} aria-hidden="true" />
            </button>
            {open && (
                <div className="mt-2 rounded-xl bg-gray-50 p-4 space-y-3">
                    {credentials.length === 0
                        ? <p className="text-sm text-gray-600">{t('credentials.empty')}</p>
                        : <CredentialList credentials={credentials} onChanged={onChanged} />}
                    <Button size="sm" variant="secondary" onClick={() => setAdding(true)}>{t('credentials.add')}</Button>
                </div>
            )}
            {adding && (
                <CredentialModal worker={worker} defaultTrade={defaultTrade} onClose={() => setAdding(false)}
                    onSaved={() => { setAdding(false); onChanged(); }} />
            )}
        </div>
    );
};

export default WorkerCredentials;
