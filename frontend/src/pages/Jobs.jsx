import { useState, useEffect, useMemo, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';
import { FaBriefcase } from 'react-icons/fa';
import { FiAlertTriangle, FiCalendar, FiCheck, FiClock, FiMapPin, FiPlus, FiSearch, FiUser } from 'react-icons/fi';
import { isBefore, isSameDay, startOfDay } from 'date-fns';
import { jobsAPI, customersAPI, workersAPI, paymentsAPI } from '../api/client';
import { JobPaymentControl } from '../components/PaymentControls';
import { latestPaymentByJob } from '../utils/money';
import { formatMoney, formatRelativeDateTime, jobTitle } from '../utils/format';
import { industryLabels } from '../utils/industry';
import Layout from '../components/Layout';
import { ListSkeleton } from '../components/Skeleton';
import { useLanguage } from '../context/LanguageContext';
import { useLeadResults, useOnNewWin } from '../context/LeadResultsContext';
import { useAuth } from '../context/AuthContext';
import JobModal from '../components/JobModal';
import { Badge, Button, Card, EmptyState, ErrorState, Menu, PageHeader, Phone, SearchInput, StatusChip, useFeedback } from '../components/ui';
import cx from '../components/ui/cx';

const FILTERS = ['all', 'unassigned', 'scheduled', 'in_progress', 'completed', 'cancelled'];

const isClosed = (job) => job.status === 'completed' || job.status === 'cancelled';

// A job still needs someone when it has no technician and isn't finished (this includes
// jobs a technician declined and jobs won through find-service bidding).
export const needsTechnician = (job) =>
    !job.worker_id && !isClosed(job);

const digitsOf = (value) => String(value || '').replace(/\D/g, '').replace(/^972/, '0');

// Matches a job by title, description, customer, address, technician or phone (0501234567,
// 050-123-4567 and +972501234567 all find the same customer).
const matchesSearch = (job, query, t) => {
    const q = query.trim().toLowerCase();
    if (!q) return true;
    const text = [jobTitle(job, t), job.description, job.customer?.name, job.customer?.address, job.worker?.name]
        .filter(Boolean).join(' ').toLowerCase();
    const digits = /^[\d\s+-]+$/.test(q) ? digitsOf(q) : '';
    return text.includes(q) || (digits.length >= 3 && digitsOf(job.customer?.phone).includes(digits));
};

// The order an owner works in: what is late, today, what is next, then finished work.
const groupJobs = (jobs) => {
    const now = new Date();
    const groups = { overdue: [], today: [], upcoming: [], closed: [] };
    jobs.forEach((job) => {
        const at = new Date(job.scheduled_at);
        if (isClosed(job)) groups.closed.push(job);
        else if (isSameDay(at, now)) groups.today.push(job);
        else if (isBefore(at, startOfDay(now))) groups.overdue.push(job);
        else groups.upcoming.push(job);
    });
    const byTime = (a, b) => new Date(a.scheduled_at) - new Date(b.scheduled_at);
    ['overdue', 'today', 'upcoming'].forEach((g) => groups[g].sort(byTime));
    groups.closed.sort((a, b) => byTime(b, a));
    return Object.entries(groups).filter(([, list]) => list.length > 0);
};

const Jobs = () => {
    const { t } = useLanguage();
    const { notify, confirm } = useFeedback();
    const [searchParams, setSearchParams] = useSearchParams();
    const { organization } = useAuth();
    const labels = industryLabels(t, organization?.industry);

    const [jobs, setJobs] = useState([]);
    const [customers, setCustomers] = useState([]);
    const [workers, setWorkers] = useState([]);
    const [paymentsByJob, setPaymentsByJob] = useState({});
    const [loading, setLoading] = useState(true);
    const [failed, setFailed] = useState(false);
    const [search, setSearch] = useState('');
    const [busyJobId, setBusyJobId] = useState(null);
    const [showCreateModal, setShowCreateModal] = useState(false);
    const [editingJob, setEditingJob] = useState(null);

    // The filter lives in the URL, so Back and shared links keep it.
    const requested = searchParams.get('filter');
    const filter = FILTERS.includes(requested) ? requested : 'all';
    const focusedJobId = Number(searchParams.get('job')) || null;
    const setFilter = (next) => setSearchParams(next === 'all' ? {} : { filter: next }, { replace: true });

    useEffect(() => {
        loadData();
        loadPayments();
    }, []);

    // Payments load on their own so a payments failure never hides the jobs list.
    const loadPayments = async () => {
        try {
            const res = await paymentsAPI.getAll();
            setPaymentsByJob(latestPaymentByJob(res.data));
        } catch (error) {
            console.error('Failed to load payments:', error);
        }
    };

    const loadData = async () => {
        try {
            const [jobsRes, customersRes, techniciansRes] = await Promise.all([
                jobsAPI.getAll(),
                customersAPI.getAll(),
                workersAPI.getAll(true),
            ]);
            setJobs(jobsRes.data || []);
            setCustomers(customersRes.data || []);
            setWorkers(techniciansRes.data || []);
            setFailed(false);
        } catch (error) {
            console.error('Failed to load data:', error);
            setFailed(true);
        } finally {
            setLoading(false);
        }
    };

    useOnNewWin(loadData);
    const { refresh: refreshLeadResults } = useLeadResults();

    const retry = () => {
        setLoading(true);
        loadData();
        loadPayments();
    };

    const handleCreateJob = async (jobData) => {
        try {
            await jobsAPI.create(jobData);
            await loadData();
            setShowCreateModal(false);
            notify.success(t('jobs.created'));
        } catch (error) {
            console.error('Failed to create job:', error);
            notify.error(t('jobs.failedCreate'));
        }
    };

    const handleUpdateJob = async (jobData) => {
        try {
            await jobsAPI.update(editingJob.id, jobData);
            // PUT /jobs/:id doesn't touch the technician; (re)assignment has its own endpoint.
            if ((jobData.technician_id || null) !== (editingJob.worker_id || null)) {
                await jobsAPI.assignTechnician(editingJob.id, jobData.technician_id || null);
            }
            await loadData();
            setEditingJob(null);
            notify.success(t('jobs.saved'));
        } catch (error) {
            console.error('Failed to update job:', error);
            notify.error(t('jobs.failedUpdate'));
        }
    };

    const handleAssignTechnician = async (jobId, technicianId) => {
        setBusyJobId(jobId);
        try {
            await jobsAPI.assignTechnician(jobId, technicianId);
            await loadData();
            notify.success(t(technicianId ? 'jobs.assigned' : 'jobs.unassignedDone'));
        } catch (error) {
            console.error('Failed to assign technician:', error);
            notify.error(t('jobs.failedAssign'));
        } finally {
            setBusyJobId(null);
        }
    };

    const handleUpdateStatus = async (jobId, status) => {
        setBusyJobId(jobId);
        try {
            await jobsAPI.updateStatus(jobId, status);
            refreshLeadResults(); // cancelling a won job turns its alert off
            await loadData();
        } catch (error) {
            console.error('Failed to update status:', error);
            notify.error(error.response?.data?.error === 'Assign a technician first'
                ? t('jobs.assignFirst')
                : t('jobs.failedStatus'));
        } finally {
            setBusyJobId(null);
        }
    };

    // A job won on RouteWise: the customer sees it when the business drops it.
    const customerIsWaiting = (jobId) => {
        const job = jobs.find((j) => j.id === jobId);
        return job?.metadata?.source === 'service_request' && !isClosed(job);
    };

    const handleCancelJob = async (jobId) => {
        const ok = await confirm(t(customerIsWaiting(jobId) ? 'jobs.cancelConfirmWon' : 'jobs.cancelConfirm'), {
            danger: true, confirmLabel: t('jobs.cancelJob'), cancelLabel: t('jobs.keepJob'),
        });
        if (ok) await handleUpdateStatus(jobId, 'cancelled');
    };

    const handleDeleteJob = async (jobId) => {
        const ok = await confirm(t(customerIsWaiting(jobId) ? 'jobs.deleteConfirmWon' : 'jobs.deleteConfirm'), { danger: true, confirmLabel: t('jobs.delete') });
        if (!ok) return;
        try {
            await jobsAPI.delete(jobId);
            refreshLeadResults();
            await loadData();
            notify.success(t('jobs.deleted'));
        } catch (error) {
            console.error('Failed to delete job:', error);
            notify.error(t(error.response?.status === 409 ? 'jobs.deleteHasPayments' : 'jobs.failedDelete'));
        }
    };

    const filteredJobs = useMemo(() => jobs.filter((job) =>
        (filter === 'all' || (filter === 'unassigned' ? needsTechnician(job) : job.status === filter))
        && matchesSearch(job, search, t)
    ), [jobs, filter, search, t]);
    const groups = useMemo(() => groupJobs(filteredJobs), [filteredJobs]);
    const unassignedCount = jobs.filter(needsTechnician).length;

    const filterLabels = {
        all: t('jobs.filterAll'),
        unassigned: t('jobs.filterUnassigned'),
        scheduled: t('status.scheduled'),
        in_progress: t('status.inProgress'),
        completed: t('status.completed'),
        cancelled: t('status.cancelled'),
    };

    const newJobButton = (
        <Button variant="accent" onClick={() => setShowCreateModal(true)}>
            <FiPlus className="w-4 h-4" aria-hidden="true" />
            {labels.newJob}
        </Button>
    );

    const renderList = () => {
        if (loading) return <ListSkeleton rows={5} />;
        if (failed && jobs.length === 0) return <Card padded={false}><ErrorState onRetry={retry} /></Card>;
        if (jobs.length === 0) {
            return (
                <Card padded={false}>
                    <EmptyState icon={FaBriefcase} title={t('jobs.noJobs')} hint={t('jobs.noJobsHint')} action={newJobButton} />
                </Card>
            );
        }
        if (filteredJobs.length === 0) {
            const query = search.trim();
            return (
                <Card padded={false}>
                    <EmptyState
                        icon={FiSearch}
                        title={query ? t('common.noMatches', { query }) : t(filter === 'unassigned' ? 'jobs.allAssigned' : 'jobs.noneInFilter')}
                        action={(
                            <Button variant="secondary" onClick={() => { setSearch(''); setFilter('all'); }}>
                                {t('jobs.showAll')}
                            </Button>
                        )}
                    />
                </Card>
            );
        }
        return (
            <div className="space-y-6">
                {groups.map(([group, list]) => (
                    <section key={group} aria-labelledby={`jobs-${group}`}>
                        <h2 id={`jobs-${group}`}
                            className={cx('mb-2 text-sm font-semibold', group === 'overdue' ? 'text-danger-700' : 'text-gray-600')}>
                            {t(`jobs.groups.${group}`)} <span className="font-medium tabular-nums">({list.length})</span>
                        </h2>
                        <Card padded={false}>
                            <ul className="divide-y divide-gray-100">
                                {list.map((job) => (
                                    <JobItem
                                        key={job.id}
                                        job={job}
                                        technicians={workers}
                                        focused={job.id === focusedJobId}
                                        busy={busyJobId === job.id}
                                        onEdit={() => setEditingJob(job)}
                                        onCancel={() => handleCancelJob(job.id)}
                                        onDelete={() => handleDeleteJob(job.id)}
                                        onAssignTechnician={handleAssignTechnician}
                                        onUpdateStatus={handleUpdateStatus}
                                        payment={paymentsByJob[job.id]}
                                        onPaymentChanged={loadPayments}
                                    />
                                ))}
                            </ul>
                        </Card>
                    </section>
                ))}
            </div>
        );
    };

    return (
        <Layout>
            <PageHeader title={labels.jobs} count={loading || failed ? null : filteredJobs.length} action={newJobButton}>
                <div className="flex flex-col lg:flex-row lg:items-center gap-3">
                    <SearchInput label={t('jobs.searchPlaceholder')} value={search} onChange={setSearch} className="lg:w-80 flex-shrink-0" />
                    {/* Scrolls sideways on phones; the negative margin lets it reach the screen edge. */}
                    <div className="-mx-4 px-4 sm:mx-0 sm:px-0 py-1 overflow-x-auto" role="group" aria-label={t('jobs.filterLabel')}>
                        <div className="flex gap-2 w-max">
                            {FILTERS.map((status) => (
                                <button
                                    key={status}
                                    type="button"
                                    onClick={() => setFilter(status)}
                                    aria-pressed={filter === status}
                                    className={cx(
                                        'h-11 sm:h-9 px-4 rounded-full border text-sm font-medium transition-colors',
                                        'focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-1',
                                        filter === status
                                            ? 'bg-brand border-brand text-white'
                                            : 'bg-white border-gray-300 text-gray-700 hover:bg-gray-50',
                                    )}
                                >
                                    {filterLabels[status]}
                                    {status === 'unassigned' && unassignedCount > 0 && (
                                        <span className="ms-1.5 inline-flex items-center justify-center min-w-[1.25rem] h-5 px-1 rounded-full bg-amber-100 text-amber-900 text-xs font-bold">
                                            {unassignedCount}
                                        </span>
                                    )}
                                </button>
                            ))}
                        </div>
                    </div>
                </div>
            </PageHeader>

            {renderList()}

            {showCreateModal && (
                <JobModal
                    customers={customers}
                    technicians={workers}
                    onSave={handleCreateJob}
                    onClose={() => setShowCreateModal(false)}
                />
            )}

            {editingJob && (
                <JobModal
                    job={editingJob}
                    customers={customers}
                    technicians={workers}
                    onSave={handleUpdateJob}
                    onClose={() => setEditingJob(null)}
                />
            )}
        </Layout>
    );
};

// ─── JobItem ──────────────────────────────────────────────────────────────────
const JobItem = ({ job, technicians, focused, busy, onEdit, onCancel, onDelete, onAssignTechnician, onUpdateStatus, payment, onPaymentChanged }) => {
    const { t, language } = useLanguage();
    const ref = useRef(null);
    const title = jobTitle(job, t);

    // Opened from the dashboard (?job=12): bring the job into view.
    useEffect(() => {
        if (focused) ref.current?.scrollIntoView?.({ block: 'center' });
    }, [focused]);

    // An inactive technician isn't in the active list but can still hold the job.
    const options = job.worker_id && !technicians.some((tech) => tech.id === job.worker_id)
        ? [...technicians, { id: job.worker_id, name: job.worker?.name || `#${job.worker_id}` }]
        : technicians;

    return (
        <li ref={ref} className={cx('px-4 sm:px-6 py-4', focused && 'bg-brand-50/60')}>
            <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <h3 className="text-base font-semibold text-gray-900 break-words"><bdi>{title}</bdi></h3>
                        <StatusChip status={job.status} t={t} />
                    </div>
                    <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-gray-600">
                        <span className="inline-flex items-center gap-1.5 font-medium text-gray-900">
                            <FiCalendar className="w-4 h-4 text-gray-500 flex-shrink-0" aria-hidden="true" />
                            {formatRelativeDateTime(job.scheduled_at, t)}
                        </span>
                        {job.customer?.name && (
                            <span className="inline-flex items-center gap-1.5 min-w-0">
                                <FiUser className="w-4 h-4 text-gray-500 flex-shrink-0" aria-hidden="true" />
                                <bdi className="truncate">{job.customer.name}</bdi>
                            </span>
                        )}
                        <Phone value={job.customer?.phone} link className="text-brand font-medium py-1" />
                        {job.customer?.address && (
                            <span className="inline-flex items-center gap-1.5 min-w-0">
                                <FiMapPin className="w-4 h-4 text-gray-500 flex-shrink-0" aria-hidden="true" />
                                <bdi>{job.customer.address}</bdi>
                            </span>
                        )}
                    </div>
                    {job.description && (
                        <p className="mt-1.5 text-sm text-gray-600 line-clamp-2"><bdi>{job.description}</bdi></p>
                    )}
                </div>
                {job.price != null && job.price !== 0 && (
                    <span className="text-base font-bold text-gray-900 flex-shrink-0 tabular-nums">
                        {formatMoney(job.price, language)}
                    </span>
                )}
            </div>

            <div className="mt-3 flex flex-wrap items-center gap-2">
                <AssignmentBadge job={job} />

                {!isClosed(job) && (
                    <select
                        aria-label={t('jobs.assignTo')}
                        value={job.worker_id || ''}
                        disabled={busy}
                        onChange={(e) => onAssignTechnician(job.id, e.target.value ? parseInt(e.target.value, 10) : null)}
                        className={cx(
                            'h-11 sm:h-9 max-w-[12rem] text-base sm:text-sm border rounded-lg px-2 bg-white text-gray-800 focus:outline-none focus:ring-2 focus:ring-brand-500/40 disabled:opacity-60',
                            job.worker_id ? 'border-gray-300' : 'border-amber-500',
                        )}
                    >
                        <option value="">{t(job.worker_id ? 'jobs.unassigned' : 'jobs.chooseTechnician')}</option>
                        {options.map((tech) => (
                            <option key={tech.id} value={tech.id}>{tech.name}</option>
                        ))}
                    </select>
                )}

                {/* Work can't start or finish until someone is on the job (the API enforces it too). */}
                {job.status === 'scheduled' && job.worker_id && (
                    <Button size="sm" variant="secondary" disabled={busy} onClick={() => onUpdateStatus(job.id, 'in_progress')}>
                        {t('jobs.startJob')}
                    </Button>
                )}
                {job.status === 'in_progress' && job.worker_id && (
                    <Button size="sm" variant="success" disabled={busy} onClick={() => onUpdateStatus(job.id, 'completed')}>
                        {t('jobs.complete')}
                    </Button>
                )}

                <JobPaymentControl job={job} payment={payment} onChanged={onPaymentChanged} />

                <div className="ms-auto flex items-center">
                    <Button size="sm" variant="ghost" onClick={onEdit}>{t('jobs.edit')}</Button>
                    <Menu label={t('common.moreActions')} items={[
                        ...(isClosed(job) ? [] : [{ label: t('jobs.cancelJob'), onClick: onCancel }]),
                        { label: t('jobs.delete'), onClick: onDelete, danger: true },
                    ]} />
                </div>
            </div>
        </li>
    );
};

// ─── AssignmentBadge ──────────────────────────────────────────────────────────
// Where the job stands with its technician: offered (waiting), accepted, or needs someone
// (optionally because a technician declined it).
export const AssignmentBadge = ({ job }) => {
    const { t } = useLanguage();
    const fromBid = job.metadata?.source === 'service_request'
        && <Badge tone="indigo">{t('jobs.fromBid')}</Badge>;

    if (job.worker_id) {
        const name = job.worker?.name || '';
        return (
            <>
                {job.assignment_status === 'pending'
                    // A cancelled/completed job can keep a stale pending offer: nobody is waiting on it.
                    ? (isClosed(job) ? null : (
                        <Badge><FiClock className="w-3 h-3" aria-hidden="true" />{t('jobs.waitingFor', { name })}</Badge>
                    ))
                    : <Badge tone="success"><FiCheck className="w-3 h-3" aria-hidden="true" />{t('jobs.accepted', { name })}</Badge>}
                {fromBid}
            </>
        );
    }
    if (!needsTechnician(job)) return fromBid || null;
    return (
        <>
            <Badge tone="warning"><FiAlertTriangle className="w-3 h-3" aria-hidden="true" />{t('jobs.needsTechnician')}</Badge>
            {job.declined_by_name && <Badge tone="danger">{t('jobs.declinedBy', { name: job.declined_by_name })}</Badge>}
            {job.decline_reason && (
                <span className="text-sm text-danger-700">{t('jobs.declineReason', { reason: job.decline_reason })}</span>
            )}
            {fromBid}
        </>
    );
};

export default Jobs;
