import { useCallback, useEffect, useState } from 'react';
import { FiShield } from 'react-icons/fi';
import { credentialsAPI } from '../api/client';
import { useLanguage } from '../context/LanguageContext';
import CredentialList from './CredentialList';
import CredentialModal from './CredentialModal';
import { Button, Card, CardHeader, ErrorState } from './ui';

// The business's own insurance (optional): not tied to a technician.
const InsuranceCard = () => {
    const { t } = useLanguage();
    const [documents, setDocuments] = useState(null); // null while loading
    const [failed, setFailed] = useState(false);
    const [adding, setAdding] = useState(false);

    const load = useCallback(async () => {
        try {
            const res = await credentialsAPI.getAll();
            setDocuments((res.data.credentials || []).filter((c) => c.kind === 'insurance'));
            setFailed(false);
        } catch (err) {
            console.error('Failed to load insurance:', err);
            setFailed(true);
        }
    }, []);

    useEffect(() => { load(); }, [load]);

    return (
        <Card>
            <CardHeader icon={FiShield} title={t('credentials.insuranceTitle')} subtitle={t('credentials.insuranceHint')} />
            <div className="mt-5 space-y-4">
                {failed && <ErrorState onRetry={load} />}
                {!failed && documents?.length === 0 && <p className="text-sm text-gray-600">{t('credentials.noInsurance')}</p>}
                {!failed && documents?.length > 0 && <CredentialList credentials={documents} onChanged={load} />}
                <div className="flex justify-end">
                    <Button variant="secondary" onClick={() => setAdding(true)} className="w-full sm:w-auto">
                        {t('credentials.addInsurance')}
                    </Button>
                </div>
            </div>
            {adding && <CredentialModal onClose={() => setAdding(false)} onSaved={() => { setAdding(false); load(); }} />}
        </Card>
    );
};

export default InsuranceCard;
