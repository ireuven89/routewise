import { useState, useEffect, useCallback, useRef } from 'react';
import { FaUsers } from 'react-icons/fa';
import { FiMail, FiMapPin, FiPlus, FiSearch } from 'react-icons/fi';
import { customersAPI } from '../api/client';
import Layout from '../components/Layout';
import { ListSkeleton } from '../components/Skeleton';
import { useLanguage } from '../context/LanguageContext';
import CustomerModal from '../components/CustomerModal';
import { Avatar, Button, Card, EmptyState, ErrorState, Menu, PageHeader, Phone, SearchInput, useFeedback } from '../components/ui';

const SEARCH_DELAY_MS = 250;

const Customers = () => {
    const { t } = useLanguage();
    const { notify, confirm } = useFeedback();
    const [customers, setCustomers] = useState([]);
    const [loading, setLoading] = useState(true);
    const [failed, setFailed] = useState(false);
    const [showModal, setShowModal] = useState(false);
    const [editingCustomer, setEditingCustomer] = useState(null);
    const [searchTerm, setSearchTerm] = useState(''); // what is typed
    const [query, setQuery] = useState(''); // what was searched for
    const latest = useRef(0);

    useEffect(() => {
        const timer = setTimeout(() => setQuery(searchTerm.trim()), SEARCH_DELAY_MS);
        return () => clearTimeout(timer);
    }, [searchTerm]);

    const loadCustomers = useCallback(async () => {
        const request = ++latest.current;
        try {
            const response = await customersAPI.getAll(query);
            if (request !== latest.current) return; // a newer search is already on its way
            setCustomers(response.data || []);
            setFailed(false);
        } catch (error) {
            if (request !== latest.current) return;
            console.error('Failed to load customers:', error);
            setFailed(true);
        }
        setLoading(false);
    }, [query]);

    useEffect(() => {
        loadCustomers();
    }, [loadCustomers]);

    const handleCreate = async (customerData) => {
        try {
            await customersAPI.create(customerData);
            await loadCustomers();
            setShowModal(false);
            notify.success(t('customers.created'));
        } catch (error) {
            console.error('Failed to create customer:', error);
            notify.error(t('customers.failedCreate'));
        }
    };

    const handleUpdate = async (customerData) => {
        try {
            await customersAPI.update(editingCustomer.id, customerData);
            await loadCustomers();
            setEditingCustomer(null);
            notify.success(t('customers.saved'));
        } catch (error) {
            console.error('Failed to update customer:', error);
            notify.error(t('customers.failedUpdate'));
        }
    };

    const handleDelete = async (customer) => {
        const ok = await confirm(t('customers.deleteConfirm'), {
            title: t('customers.deleteTitle', { name: customer.name }), danger: true, confirmLabel: t('jobs.delete'),
        });
        if (!ok) return;
        try {
            await customersAPI.delete(customer.id);
            await loadCustomers();
            notify.success(t('customers.deleted'));
        } catch (error) {
            console.error('Failed to delete customer:', error);
            notify.error(t('customers.failedDelete'));
        }
    };

    const addButton = (
        <Button variant="accent" onClick={() => setShowModal(true)}>
            <FiPlus className="w-4 h-4" aria-hidden="true" />
            {t('customers.addCustomer')}
        </Button>
    );

    const renderList = () => {
        if (loading) return <ListSkeleton />;
        if (failed) return <Card padded={false}><ErrorState onRetry={() => { setLoading(true); loadCustomers(); }} /></Card>;
        if (customers.length === 0) {
            return (
                <Card padded={false}>
                    {query ? (
                        <EmptyState icon={FiSearch} title={t('common.noMatches', { query })}
                            action={<Button variant="secondary" onClick={() => setSearchTerm('')}>{t('common.clearSearch')}</Button>} />
                    ) : (
                        <EmptyState icon={FaUsers} title={t('customers.noCustomers')} hint={t('customers.noCustomersHint')} action={addButton} />
                    )}
                </Card>
            );
        }
        return (
            <Card padded={false}>
                <ul className="divide-y divide-gray-100">
                    {customers.map((customer) => (
                        <li key={customer.id} className="flex items-start gap-3 sm:gap-4 px-4 sm:px-6 py-4">
                            <Avatar name={customer.name} className="hidden sm:flex" />
                            <div className="flex-1 min-w-0">
                                <h2 className="text-base font-semibold text-gray-900 break-words"><bdi>{customer.name}</bdi></h2>
                                <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-gray-600">
                                    <Phone value={customer.phone} link className="text-brand font-medium py-1" />
                                    {customer.address && (
                                        <span className="inline-flex items-center gap-1.5 min-w-0">
                                            <FiMapPin className="w-4 h-4 text-gray-500 flex-shrink-0" aria-hidden="true" />
                                            <bdi>{customer.address}</bdi>
                                        </span>
                                    )}
                                    {customer.email && (
                                        <a href={`mailto:${customer.email}`} className="inline-flex items-center gap-1.5 min-w-0 max-w-full hover:underline">
                                            <FiMail className="w-4 h-4 text-gray-500 flex-shrink-0" aria-hidden="true" />
                                            <bdi dir="ltr" className="truncate">{customer.email}</bdi>
                                        </a>
                                    )}
                                </div>
                                {customer.notes && (
                                    <p className="mt-1.5 text-sm text-gray-600 line-clamp-2"><bdi>{customer.notes}</bdi></p>
                                )}
                            </div>
                            <div className="flex items-center flex-shrink-0">
                                <Button size="sm" variant="ghost" onClick={() => setEditingCustomer(customer)}>{t('jobs.edit')}</Button>
                                <Menu label={t('common.moreActions')} items={[{ label: t('jobs.delete'), onClick: () => handleDelete(customer), danger: true }]} />
                            </div>
                        </li>
                    ))}
                </ul>
            </Card>
        );
    };

    return (
        <Layout>
            <PageHeader title={t('customers.title')} count={loading || failed ? null : customers.length} action={addButton}>
                <SearchInput label={t('customers.searchPlaceholder')} value={searchTerm} onChange={setSearchTerm} className="sm:max-w-sm" />
            </PageHeader>

            {renderList()}

            {showModal && (
                <CustomerModal onSave={handleCreate} onClose={() => setShowModal(false)} />
            )}
            {editingCustomer && (
                <CustomerModal
                    customer={editingCustomer}
                    onSave={handleUpdate}
                    onClose={() => setEditingCustomer(null)}
                />
            )}
        </Layout>
    );
};

export default Customers;
