import { useState, useEffect, useCallback } from 'react';
import { FaHardHat } from 'react-icons/fa';
import { FiHome, FiMail, FiPlus, FiSearch } from 'react-icons/fi';
import { credentialsAPI, workersAPI } from '../api/client';
import Layout from '../components/Layout';
import { ListSkeleton } from '../components/Skeleton';
import { useLanguage } from '../context/LanguageContext';
import { useAuth } from '../context/AuthContext';
import WorkerModal from '../components/WorkerModal';
import WorkerCredentials from '../components/WorkerCredentials';
import { industryLabels } from '../utils/industry';
import { Avatar, Badge, Button, Card, EmptyState, ErrorState, Menu, PageHeader, Phone, SearchInput, useFeedback } from '../components/ui';

const Workers = () => {
    const { t } = useLanguage();
    const { notify, confirm } = useFeedback();
    const { organization } = useAuth();
    const labels = industryLabels(t, organization?.industry);

    const [workers, setWorkers] = useState([]);
    const [credentials, setCredentials] = useState(null); // null until loaded
    const [loading, setLoading] = useState(true);
    const [failed, setFailed] = useState(false);
    const [showModal, setShowModal] = useState(false);
    const [editingWorker, setEditingWorker] = useState(null);
    const [showActiveOnly, setShowActiveOnly] = useState(true);
    const [search, setSearch] = useState('');

    const loadWorkers = useCallback(async () => {
        try {
            const response = await workersAPI.getAll(showActiveOnly);
            setWorkers(response.data || []);
            setFailed(false);
        } catch (error) {
            console.error('Failed to load workers:', error);
            setFailed(true);
        } finally {
            setLoading(false);
        }
    }, [showActiveOnly]);

    useEffect(() => {
        loadWorkers();
    }, [loadWorkers]);

    // Documents are an extra on this page: if they fail to load, the technicians still show.
    const loadCredentials = useCallback(async () => {
        try {
            const response = await credentialsAPI.getAll();
            setCredentials(response.data.credentials || []);
        } catch (error) {
            console.error('Failed to load documents:', error);
            setCredentials(null);
        }
    }, []);

    useEffect(() => {
        loadCredentials();
    }, [loadCredentials]);

    const handleCreate = async (workerData) => {
        try {
            await workersAPI.create(workerData);
            await loadWorkers();
            setShowModal(false);
            notify.success(t('workers.created', { name: workerData.name }));
        } catch (error) {
            console.error('Failed to create worker:', error);
            notify.error(t('workers.failedCreate'));
        }
    };

    const handleUpdate = async (workerData) => {
        try {
            await workersAPI.update(editingWorker.id, workerData);
            await loadWorkers();
            setEditingWorker(null);
            notify.success(t('workers.saved'));
        } catch (error) {
            console.error('Failed to update worker:', error);
            notify.error(t('workers.failedUpdate'));
        }
    };

    const handleDelete = async (worker) => {
        const ok = await confirm(t('workers.deleteConfirm'), {
            title: t('customers.deleteTitle', { name: worker.name }), danger: true, confirmLabel: t('jobs.delete'),
        });
        if (!ok) return;
        try {
            await workersAPI.delete(worker.id);
            await loadWorkers();
            notify.success(t('workers.deleted'));
        } catch (error) {
            console.error('Failed to delete worker:', error);
            notify.error(t('workers.failedDelete'));
        }
    };

    const query = search.trim();
    const filteredWorkers = workers.filter((w) => w.name?.toLowerCase().includes(query.toLowerCase()));

    const addButton = (
        <Button variant="accent" onClick={() => setShowModal(true)}>
            <FiPlus className="w-4 h-4" aria-hidden="true" />
            {labels.addWorker}
        </Button>
    );

    const renderList = () => {
        if (loading) return <ListSkeleton />;
        if (failed) return <Card padded={false}><ErrorState onRetry={() => { setLoading(true); loadWorkers(); }} /></Card>;
        if (filteredWorkers.length === 0) {
            return (
                <Card padded={false}>
                    {query ? (
                        <EmptyState icon={FiSearch} title={t('common.noMatches', { query })}
                            action={<Button variant="secondary" onClick={() => setSearch('')}>{t('common.clearSearch')}</Button>} />
                    ) : (
                        <EmptyState icon={FaHardHat} title={t('dashboard.noWorkersYet', { workers: labels.workers.toLowerCase() })}
                            hint={t('workers.noWorkersHint')} action={addButton} />
                    )}
                </Card>
            );
        }
        return (
            <Card padded={false}>
                <ul className="divide-y divide-gray-100">
                    {filteredWorkers.map((worker) => (
                        <li key={worker.id} className="flex flex-wrap items-start gap-x-3 sm:gap-x-4 px-4 sm:px-6 py-4">
                            <Avatar name={worker.name} muted={!worker.is_active} className="hidden sm:flex" />
                            <div className="flex-1 min-w-0">
                                <div className="flex flex-wrap items-center gap-2">
                                    <h2 className="text-base font-semibold text-gray-900 break-words"><bdi>{worker.name}</bdi></h2>
                                    {!worker.is_active && <Badge>{t('workers.inactive')}</Badge>}
                                </div>
                                <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-gray-600">
                                    <Phone value={worker.phone} link className="text-brand font-medium py-1" />
                                    {worker.home_address && (
                                        <span className="inline-flex items-center gap-1.5 min-w-0">
                                            <FiHome className="w-4 h-4 text-gray-500 flex-shrink-0" aria-hidden="true" />
                                            <bdi>{worker.home_address}</bdi>
                                        </span>
                                    )}
                                    {worker.email && (
                                        <a href={`mailto:${worker.email}`} className="inline-flex items-center gap-1.5 min-w-0 max-w-full hover:underline">
                                            <FiMail className="w-4 h-4 text-gray-500 flex-shrink-0" aria-hidden="true" />
                                            <bdi dir="ltr" className="truncate">{worker.email}</bdi>
                                        </a>
                                    )}
                                </div>
                            </div>
                            <div className="flex items-center flex-shrink-0">
                                <Button size="sm" variant="ghost" onClick={() => setEditingWorker(worker)}>{t('jobs.edit')}</Button>
                                <Menu label={t('common.moreActions')} items={[{ label: t('jobs.delete'), onClick: () => handleDelete(worker), danger: true }]} />
                            </div>
                            {credentials && (
                                <WorkerCredentials worker={worker} defaultTrade={organization?.industry} onChanged={loadCredentials}
                                    credentials={credentials.filter((c) => c.worker_id === worker.id)} />
                            )}
                        </li>
                    ))}
                </ul>
            </Card>
        );
    };

    return (
        <Layout>
            <PageHeader title={labels.workers} count={loading || failed ? null : filteredWorkers.length} action={addButton}>
                <div className="flex flex-wrap items-center gap-x-6 gap-y-1">
                    <SearchInput label={t('workers.searchByName')} value={search} onChange={setSearch} className="w-full sm:w-80" />
                    <label className="flex items-center gap-2.5 min-h-[44px] cursor-pointer">
                        <input
                            type="checkbox"
                            checked={showActiveOnly}
                            onChange={(e) => setShowActiveOnly(e.target.checked)}
                            className="w-5 h-5 rounded border-gray-300 accent-brand"
                        />
                        <span className="text-sm text-gray-700">{t('workers.showActiveOnly')}</span>
                    </label>
                </div>
            </PageHeader>

            {renderList()}

            {showModal && <WorkerModal onSave={handleCreate} onClose={() => setShowModal(false)} />}
            {editingWorker && (
                <WorkerModal
                    worker={editingWorker}
                    onSave={handleUpdate}
                    onClose={() => setEditingWorker(null)}
                />
            )}
        </Layout>
    );
};

export default Workers;
