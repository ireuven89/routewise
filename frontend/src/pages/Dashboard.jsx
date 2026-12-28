import { useState, useEffect, useCallback } from 'react';
import { Link } from 'react-router-dom';
import { FaCalendarCheck, FaChartBar, FaClock, FaHardHat, FaUsers } from 'react-icons/fa';
import { FiAlertTriangle, FiArrowRight, FiCheck, FiClock, FiCopy, FiPhone, FiPlus, FiUserPlus } from 'react-icons/fi';
import {
    BarChart,
    Bar,
    XAxis,
    YAxis,
    CartesianGrid,
    Tooltip,
    ResponsiveContainer,
} from 'recharts';
import Layout from '../components/Layout';
import { StatCardSkeleton, CardSkeleton } from '../components/Skeleton';
import { customersAPI, dashboardAPI, jobsAPI, workersAPI } from '../api/client';
import { needsTechnician } from './Jobs';
import { useAuth } from '../context/AuthContext';
import { useLanguage } from '../context/LanguageContext';
import { useOnNewWin } from '../context/LeadResultsContext';
import { industryLabels } from '../utils/industry';
import { formatLongDate, formatMoney, formatTime, jobTitle, localeFor } from '../utils/format';
import ServiceCallModal from '../components/ServiceCallModal';
import JobModal from '../components/JobModal';
import WonLeadsAlert from '../components/WonLeadsAlert';
import CustomerModal from '../components/CustomerModal';
import WorkerModal from '../components/WorkerModal';
import { Avatar, Button, Card, CardHeader, EmptyState, ErrorState, StatusChip, buttonClass, useFeedback } from '../components/ui';

const TODAY_LIMIT = 6;

// ─── Dashboard ───────────────────────────────────────────────────────────────
const Dashboard = () => {
    const { organization } = useAuth();
    const { t, language } = useLanguage();
    const { notify } = useFeedback();
    const isConstruction = organization?.industry === 'construction';
    const labels = industryLabels(t, organization?.industry);

    const [stats, setStats] = useState({
        totalJobs: 0,
        scheduledJobs: 0,
        activeJobs: 0,
        completedJobs: 0,
        totalCustomers: 0,
        totalWorkers: 0,
    });
    const [todayJobs, setTodayJobs] = useState([]);
    const [dispatch, setDispatch] = useState({ needsTechnician: 0, waiting: 0 });
    const [workers, setWorkers] = useState([]);
    const [customers, setCustomers] = useState([]);
    const [loading, setLoading] = useState(true);
    const [failed, setFailed] = useState(false);
    const [revenueStats, setRevenueStats] = useState(null);
    const [modal, setModal] = useState(null); // 'serviceCall' | 'job' | 'customer' | 'worker'
    const closeModal = useCallback(() => setModal(null), []);

    const fetchDashboardData = useCallback(async () => {
        try {
            const [jobsRes, customersRes, workersRes, statsRes] = await Promise.all([
                jobsAPI.getAll(),
                customersAPI.getAll(),
                workersAPI.getAll(false),
                // Revenue is extra: without it the day's work still shows.
                dashboardAPI.getStats().catch((error) => {
                    console.error('Failed to load revenue:', error);
                    return { data: null };
                }),
            ]);

            const jobs = jobsRes.data || [];
            const allWorkers = workersRes.data || [];

            setDispatch({
                needsTechnician: jobs.filter(needsTechnician).length,
                waiting: jobs.filter((j) => j.worker_id && j.assignment_status === 'pending'
                    && j.status !== 'completed' && j.status !== 'cancelled').length,
            });

            const today = new Date().toDateString();
            setTodayJobs(
                jobs
                    .filter((j) => j.status !== 'cancelled' && new Date(j.scheduled_at).toDateString() === today)
                    .sort((a, b) => new Date(a.scheduled_at) - new Date(b.scheduled_at))
            );

            setStats({
                totalJobs: jobs.length,
                scheduledJobs: jobs.filter((j) => j.status === 'scheduled').length,
                activeJobs: jobs.filter((j) => j.status === 'in_progress').length,
                completedJobs: jobs.filter((j) => j.status === 'completed').length,
                totalCustomers: customersRes.data?.length || 0,
                totalWorkers: allWorkers.length,
            });
            setWorkers(allWorkers);
            setCustomers(customersRes.data || []);
            setRevenueStats(statsRes.data?.revenue || null);
            setFailed(false);
        } catch (error) {
            console.error('Error fetching dashboard data:', error);
            setFailed(true);
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        fetchDashboardData();
    }, [fetchDashboardData]);
    useOnNewWin(fetchDashboardData);

    // Saves from a dialog: close it and refresh, or keep it open and say what went wrong.
    const save = (request, successKey, errorKey) => async (data) => {
        try {
            await request(data);
            closeModal();
            notify.success(t(successKey, { name: data.name }));
            fetchDashboardData();
        } catch (error) {
            console.error('Failed to save:', error);
            notify.error(t(errorKey));
        }
    };

    const activeWorkers = workers.filter((w) => w.is_active);

    return (
        <Layout>
            <div className="space-y-6">
                {/* ── Greeting and the two ways to add work ───────────────── */}
                <div className="rounded-2xl bg-gradient-to-br from-brand to-brand-500 px-5 py-5 sm:px-8 sm:py-6 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
                    <div className="min-w-0">
                        <p className="text-brand-100 text-sm font-medium">{formatLongDate(new Date(), language)}</p>
                        <h1 className="text-2xl font-bold text-white mt-1 break-words">
                            {t('dashboard.welcome')} <bdi>{organization?.name || ''}</bdi>
                        </h1>
                    </div>
                    <div className="flex flex-col sm:flex-row gap-2 flex-shrink-0">
                        <Button variant="accent" onClick={() => setModal('serviceCall')}>
                            <FiPhone className="w-4 h-4" aria-hidden="true" />
                            {t('dashboard.newServiceCall')}
                        </Button>
                        <button type="button" onClick={() => setModal('job')}
                            className="inline-flex items-center justify-center gap-2 h-11 sm:h-10 px-4 rounded-xl text-sm font-semibold bg-white/15 text-white hover:bg-white/25 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-white">
                            <FiPlus className="w-4 h-4" aria-hidden="true" />
                            {labels.newJob}
                        </button>
                    </div>
                </div>

                <WonLeadsAlert />

                {failed && (
                    <Card padded={false}>
                        <ErrorState onRetry={() => { setLoading(true); fetchDashboardData(); }} />
                    </Card>
                )}

                {/* ── Dispatch banner ─────────────────────────────────────── */}
                {(dispatch.needsTechnician > 0 || dispatch.waiting > 0) && (
                    <div className="rounded-2xl border border-amber-200 bg-amber-50 px-5 py-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3" data-testid="dispatch-banner">
                        <div className="text-sm text-amber-900 space-y-1">
                            {dispatch.needsTechnician > 0 && (
                                <p className="font-semibold flex items-center gap-2">
                                    <FiAlertTriangle className="w-4 h-4 flex-shrink-0" aria-hidden="true" />
                                    {t(dispatch.needsTechnician === 1 ? 'dashboard.dispatchNeedsTechnicianOne' : 'dashboard.dispatchNeedsTechnician', { count: dispatch.needsTechnician })}
                                </p>
                            )}
                            {dispatch.waiting > 0 && (
                                <p className="flex items-center gap-2">
                                    <FiClock className="w-4 h-4 flex-shrink-0" aria-hidden="true" />
                                    {t(dispatch.waiting === 1 ? 'dashboard.dispatchWaitingOne' : 'dashboard.dispatchWaiting', { count: dispatch.waiting })}
                                </p>
                            )}
                        </div>
                        {dispatch.needsTechnician > 0 && (
                            <Link to="/jobs?filter=unassigned" className={buttonClass('primary')}>
                                {t('dashboard.dispatchCta')}
                            </Link>
                        )}
                    </div>
                )}

                {!failed && (
                    <>
                        {/* ── The day's work first ────────────────────────── */}
                        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
                            <div className="lg:col-span-2 space-y-6">
                                {loading ? <CardSkeleton /> : (
                                    <TodaySchedulePanel jobs={todayJobs} t={t} onNewJob={() => setModal('job')} />
                                )}
                                {!loading && isConstruction && (
                                    <TeamPanel workers={activeWorkers.slice(0, 7)} labels={labels} t={t} onAdd={() => setModal('worker')} />
                                )}
                            </div>
                            <div className="space-y-6">
                                <QuickActionsPanel t={t} labels={labels}
                                    onAddCustomer={() => setModal('customer')} onAddWorker={() => setModal('worker')} />
                                {organization?.company_code && (
                                    <CompanyCodeCard code={organization.company_code} labels={labels} t={t} />
                                )}
                            </div>
                        </div>

                        {/* ── Totals ──────────────────────────────────────── */}
                        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
                            {loading ? (
                                <>
                                    <StatCardSkeleton /><StatCardSkeleton />
                                    <StatCardSkeleton /><StatCardSkeleton />
                                </>
                            ) : isConstruction ? (
                                <>
                                    <StatCard title={t('dashboard.activeProjects')} value={stats.activeJobs} link="/jobs?filter=in_progress" />
                                    <StatCard title={t('status.scheduled')} value={stats.scheduledJobs} link="/jobs?filter=scheduled" />
                                    <StatCard title={t('dashboard.completed')} value={stats.completedJobs} link="/jobs?filter=completed" />
                                    <StatCard title={labels.workers} value={stats.totalWorkers} link="/technicians" />
                                </>
                            ) : (
                                <>
                                    <StatCard title={t('dashboard.totalJobs')} value={stats.totalJobs} link="/jobs" />
                                    <StatCard title={t('dashboard.scheduledToday')} value={stats.scheduledJobs} link="/jobs?filter=scheduled" />
                                    <StatCard title={t('dashboard.customers')} value={stats.totalCustomers} link="/customers" />
                                    <StatCard title={labels.workers} value={stats.totalWorkers} link="/technicians" />
                                </>
                            )}
                        </div>

                        {loading ? <CardSkeleton /> : <RevenueBoardPanel revenueStats={revenueStats} t={t} language={language} />}
                    </>
                )}
            </div>

            {/* ── Modals ────────────────────────────────────────────────── */}
            {modal === 'serviceCall' && (
                <ServiceCallModal
                    workers={workers}
                    onSuccess={(result) => {
                        closeModal();
                        notify.success(t(result?.customer_created ? 'serviceCall.createdNew' : 'serviceCall.createdExisting'));
                        fetchDashboardData();
                    }}
                    onClose={closeModal}
                />
            )}
            {modal === 'job' && (
                <JobModal
                    customers={customers}
                    technicians={activeWorkers}
                    onSave={save(jobsAPI.create, 'jobs.created', 'jobs.failedCreate')}
                    onClose={closeModal}
                />
            )}
            {modal === 'customer' && (
                <CustomerModal onSave={save(customersAPI.create, 'customers.created', 'customers.failedCreate')} onClose={closeModal} />
            )}
            {modal === 'worker' && (
                <WorkerModal onSave={save(workersAPI.create, 'workers.created', 'workers.failedCreate')} onClose={closeModal} />
            )}
        </Layout>
    );
};

const FOCUS_RING = 'focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500';

// ─── StatCard ─────────────────────────────────────────────────────────────────
const StatCard = ({ title, value, link }) => (
    <Link to={link} className={`bg-white rounded-2xl border border-gray-200/70 shadow-sm p-4 sm:p-5 hover:border-brand-200 hover:shadow transition ${FOCUS_RING}`}>
        <p className="text-2xl sm:text-3xl font-bold text-brand tabular-nums">{value}</p>
        <p className="text-sm font-medium text-gray-600 mt-1">{title}</p>
    </Link>
);

// ─── Revenue Board Panel ──────────────────────────────────────────────────────
const RevenueMetric = ({ label, value }) => (
    <div>
        <dt className="text-sm text-gray-600">{label}</dt>
        <dd className="mt-1 text-xl font-bold text-gray-900 tabular-nums">{value}</dd>
    </div>
);

// "2026-12" -> "דצמ׳ 26" / "Dec 26"
const monthLabel = (month, language) => {
    const [y, m] = String(month).split('-').map(Number);
    if (!y || !m) return month;
    return new Intl.DateTimeFormat(localeFor(language), { month: 'short', year: '2-digit' }).format(new Date(y, m - 1, 1));
};

const RevenueBoardPanel = ({ revenueStats, t, language }) => {
    const isRTL = language === 'he';
    const money = (value) => formatMoney(value == null ? null : Math.round(value), language);
    const chartData = (revenueStats?.revenue_by_month || []).map((m) => ({
        name: monthLabel(m.month, language),
        revenue: m.revenue,
    }));

    return (
        <Card>
            <CardHeader icon={FaChartBar} title={t('dashboard.revenue.title')} />
            <dl className="mt-5 grid grid-cols-2 lg:grid-cols-4 gap-x-4 gap-y-5">
                <RevenueMetric label={t('dashboard.revenue.thisMonth')} value={money(revenueStats?.this_month)} />
                <RevenueMetric label={t('dashboard.revenue.thisWeek')} value={money(revenueStats?.this_week)} />
                <RevenueMetric label={t('dashboard.revenue.totalRevenue')} value={money(revenueStats?.total)} />
                <RevenueMetric label={t('dashboard.revenue.avgJobValue')} value={money(revenueStats?.avg_job_value)} />
            </dl>
            {chartData.length > 0 ? (
                <div className="mt-8">
                    <h3 className="text-sm font-medium text-gray-600 mb-4">{t('dashboard.revenue.monthlyTrend')}</h3>
                    {/* The chart itself is drawn left-to-right; in Hebrew its axes are mirrored instead. */}
                    <div dir="ltr">
                        <ResponsiveContainer width="100%" height={200}>
                            <BarChart data={chartData} margin={{ top: 4, right: 4, left: 4, bottom: 0 }}>
                                <CartesianGrid stroke="#e5e7eb" vertical={false} />
                                <XAxis dataKey="name" reversed={isRTL} tick={{ fontSize: 12, fill: '#4b5563' }} axisLine={false} tickLine={false} />
                                <YAxis orientation={isRTL ? 'right' : 'left'} width={64} tick={{ fontSize: 12, fill: '#4b5563' }}
                                    axisLine={false} tickLine={false} tickFormatter={money} />
                                <Tooltip
                                    formatter={(value) => [money(value), t('dashboard.revenue.title')]}
                                    contentStyle={{ fontSize: 13, borderRadius: 12, border: '1px solid #e5e7eb', direction: isRTL ? 'rtl' : 'ltr' }}
                                    cursor={{ fill: '#eef3f9' }}
                                />
                                <Bar dataKey="revenue" fill="#2d5a8e" radius={[4, 4, 0, 0]} maxBarSize={48} />
                            </BarChart>
                        </ResponsiveContainer>
                    </div>
                </div>
            ) : (
                <p className="mt-6 text-sm text-gray-600">{t('dashboard.revenue.noData')}</p>
            )}
        </Card>
    );
};

// ─── Panels ───────────────────────────────────────────────────────────────────
const PanelLink = ({ to, children }) => (
    <Link to={to} className={`inline-flex items-center gap-1 min-h-[2.75rem] sm:min-h-0 text-sm font-semibold text-brand-500 hover:text-brand whitespace-nowrap rounded ${FOCUS_RING}`}>
        {children}
        <FiArrowRight className="w-4 h-4 rtl:-scale-x-100" aria-hidden="true" />
    </Link>
);

const TodaySchedulePanel = ({ jobs, t, onNewJob }) => (
    <Card padded={false}>
        <CardHeader className="px-5 sm:px-6 py-4 border-b border-gray-100 items-center" icon={FaClock} title={t('dashboard.todaySchedule')}
            action={<PanelLink to="/jobs">{t('dashboard.viewAll')}</PanelLink>} />
        {jobs.length === 0 ? (
            <EmptyState icon={FaCalendarCheck} title={t('dashboard.noJobsToday')} className="py-8"
                action={<Button variant="secondary" onClick={onNewJob}>{t('dashboard.scheduleAJob')}</Button>} />
        ) : (
            <ul className="divide-y divide-gray-100">
                {jobs.slice(0, TODAY_LIMIT).map((job) => (
                    <li key={job.id}>
                        <Link to={`/jobs?job=${job.id}`} className={`flex items-start gap-4 px-5 sm:px-6 py-3.5 hover:bg-gray-50 transition-colors ${FOCUS_RING} focus-visible:ring-inset`}>
                            <span className="text-sm font-bold text-brand tabular-nums w-11 flex-shrink-0 pt-0.5">{formatTime(job.scheduled_at)}</span>
                            <span className="flex-1 min-w-0">
                                <span className="block text-sm font-semibold text-gray-900"><bdi>{jobTitle(job, t)}</bdi></span>
                                <span className="block text-sm text-gray-600 mt-0.5">
                                    <bdi>{job.customer?.name}</bdi>
                                    {job.worker?.name && <> · <bdi>{job.worker.name}</bdi></>}
                                    {needsTechnician(job) && <> · <span className="font-medium text-amber-800">{t('jobs.needsTechnician')}</span></>}
                                </span>
                            </span>
                            <StatusChip status={job.status} t={t} />
                        </Link>
                    </li>
                ))}
                {jobs.length > TODAY_LIMIT && (
                    <li className="px-5 sm:px-6 py-3">
                        <PanelLink to="/jobs">{t('dashboard.moreToday', { count: jobs.length - TODAY_LIMIT })}</PanelLink>
                    </li>
                )}
            </ul>
        )}
    </Card>
);

const TeamPanel = ({ workers, labels, t, onAdd }) => (
    <Card padded={false}>
        <CardHeader className="px-5 sm:px-6 py-4 border-b border-gray-100 items-center" icon={FaHardHat}
            title={t('dashboard.activeWorkers', { workers: labels.workers })}
            action={<PanelLink to="/technicians">{t('dashboard.viewAllWorkers', { workers: labels.workers })}</PanelLink>} />
        {workers.length === 0 ? (
            <EmptyState icon={FaUsers} title={t('dashboard.noWorkersYet', { workers: labels.workers.toLowerCase() })} className="py-8"
                action={<Button variant="secondary" onClick={onAdd}>{labels.addWorker}</Button>} />
        ) : (
            <ul className="divide-y divide-gray-100">
                {workers.map((worker) => (
                    <li key={worker.id} className="flex items-center gap-3 px-5 sm:px-6 py-3">
                        <Avatar name={worker.name} />
                        <span className="text-sm font-semibold text-gray-900 truncate"><bdi>{worker.name}</bdi></span>
                    </li>
                ))}
            </ul>
        )}
    </Card>
);

const QuickActionsPanel = ({ t, labels, onAddCustomer, onAddWorker }) => {
    const actions = [
        { onClick: onAddCustomer, icon: FiUserPlus, label: t('dashboard.addCustomer') },
        { onClick: onAddWorker, icon: FaHardHat, label: labels.addWorker },
    ];
    return (
        <Card padded={false}>
            <CardHeader className="px-5 sm:px-6 pt-5 pb-2" title={t('dashboard.quickActions')} />
            <div className="px-2 sm:px-3 pb-3">
                {actions.map(({ onClick, icon: Icon, label }) => (
                    <button key={label} type="button" onClick={onClick}
                        className={`flex items-center gap-3 w-full h-12 px-3 rounded-xl text-start text-sm font-semibold text-gray-800 hover:bg-gray-50 transition-colors ${FOCUS_RING}`}>
                        <span className="w-8 h-8 rounded-full bg-brand-50 text-brand flex items-center justify-center flex-shrink-0">
                            <Icon className="w-4 h-4" aria-hidden="true" />
                        </span>
                        {label}
                    </button>
                ))}
            </div>
        </Card>
    );
};

const CompanyCodeCard = ({ code, labels, t }) => {
    const { notify } = useFeedback();
    const [copied, setCopied] = useState(false);

    const copy = async () => {
        try {
            await navigator.clipboard.writeText(code);
            setCopied(true);
            setTimeout(() => setCopied(false), 2000);
        } catch {
            notify.error(t('dashboard.copyFailed'));
        }
    };

    return (
        <Card>
            <h2 className="text-base font-semibold text-gray-900">{t('dashboard.companyCodeLabel')}</h2>
            <p className="text-sm text-gray-600 mt-1">{t('dashboard.companyCodeDesc', { workers: labels.workers.toLowerCase() })}</p>
            <div className="mt-3 flex items-center justify-between gap-3 rounded-xl bg-gray-50 border border-gray-200 ps-4 pe-1.5 py-1.5">
                <bdi className="text-sm font-bold text-gray-900 break-words min-w-0 select-all">{code}</bdi>
                <Button size="sm" variant="ghost" onClick={copy}>
                    {copied ? <FiCheck className="w-4 h-4" aria-hidden="true" /> : <FiCopy className="w-4 h-4" aria-hidden="true" />}
                    <span aria-live="polite">{copied ? t('dashboard.copied') : t('dashboard.copy')}</span>
                </Button>
            </div>
        </Card>
    );
};

export default Dashboard;
