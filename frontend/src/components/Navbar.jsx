import { useEffect, useState } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import {
    FiBriefcase, FiCreditCard, FiHome, FiInbox, FiLogOut, FiMenu, FiSettings, FiShield, FiTool, FiUsers,
} from 'react-icons/fi';
import { useAuth } from '../context/AuthContext';
import { useLanguage } from '../context/LanguageContext';
import { useLeadResults } from '../context/LeadResultsContext';
import { industryLabels } from '../utils/industry';
import LanguageToggle from './LanguageToggle';
import { Button, Modal } from './ui';
import cx from './ui/cx';

const FOCUS = 'focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500';

// How many won leads nobody has acknowledged yet.
const WinCount = ({ count, className }) => {
    const { t } = useLanguage();
    if (!count) return null;
    return (
        <span className={cx('inline-flex items-center justify-center min-w-[1.25rem] h-5 px-1 rounded-full bg-success-700 text-white text-xs font-bold tabular-nums', className)}>
            <span aria-hidden="true">{count > 9 ? '9+' : count}</span>
            <span className="sr-only">{t('leads.wonCount', { count })}</span>
        </span>
    );
};

// Desktop: every section across the top. Below 1024px: the four most used sections in a tab
// bar at the bottom of the screen, and everything else behind its Menu button.
const Navbar = () => {
    const { user, organization, isPlatformAdmin, logout } = useAuth();
    const { t } = useLanguage();
    const { wins } = useLeadResults();
    const navigate = useNavigate();
    const { pathname } = useLocation();
    const [menuOpen, setMenuOpen] = useState(false);
    const labels = industryLabels(t, organization?.industry);
    const companyName = organization?.name || user?.company_name;

    useEffect(() => { setMenuOpen(false); }, [pathname]);

    const handleLogout = () => {
        logout();
        navigate('/login');
    };

    const sections = [
        { to: '/dashboard', label: t('nav.dashboard'), icon: FiHome, tab: true },
        { to: '/jobs', label: labels.jobs, icon: FiBriefcase, tab: true },
        { to: '/customers', label: t('nav.customers'), icon: FiUsers, tab: true },
        { to: '/technicians', label: labels.workers, icon: FiTool },
        { to: '/leads', label: t('nav.leads'), icon: FiInbox, tab: true, count: wins.length },
        { to: '/payments', label: t('nav.payments'), icon: FiCreditCard },
        { to: '/settings', label: t('nav.settings'), icon: FiSettings },
        ...(isPlatformAdmin ? [{ to: '/admin', label: t('nav.admin'), icon: FiShield }] : []),
    ];
    const tabs = sections.filter((s) => s.tab);
    const inMenu = !tabs.some((s) => pathname.startsWith(s.to));

    return (
        <>
            <header className="bg-white border-b border-gray-200 sticky top-0 z-30">
                <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-14 lg:h-16 flex items-center justify-between gap-4">
                    <Link to="/dashboard" className={cx('text-xl font-bold text-brand rounded', FOCUS)}>RouteWise</Link>

                    <nav className="hidden lg:flex self-stretch flex-1 gap-1" aria-label={t('nav.main')}>
                        {sections.map(({ to, label, count }) => (
                            <NavLink key={to} to={to} className={({ isActive }) => cx(
                                'inline-flex items-center px-2.5 xl:px-3 border-b-2 -mb-px text-sm whitespace-nowrap transition-colors', FOCUS, 'focus-visible:ring-inset',
                                isActive
                                    ? 'border-brand text-brand font-semibold'
                                    : 'border-transparent text-gray-600 font-medium hover:text-gray-900 hover:border-gray-300',
                            )}>
                                {label}
                                <WinCount count={count} className="ms-1.5" />
                            </NavLink>
                        ))}
                    </nav>

                    <div className="flex items-center gap-1 min-w-0">
                        {companyName && (
                            <span className="text-sm text-gray-600 truncate max-w-[11rem] lg:hidden xl:block xl:me-2" title={companyName}>
                                {companyName}
                            </span>
                        )}
                        <LanguageToggle className="hidden lg:inline-flex" />
                        <Button variant="secondary" size="sm" className="hidden lg:inline-flex" onClick={handleLogout}>
                            {t('nav.logout')}
                        </Button>
                    </div>
                </div>
            </header>

            <nav className="lg:hidden fixed bottom-0 inset-x-0 z-30 bg-white border-t border-gray-200 pb-[env(safe-area-inset-bottom)]"
                aria-label={t('nav.quick')}>
                <div className="max-w-lg mx-auto grid grid-cols-5">
                    {tabs.map(({ to, label, icon: Icon, count }) => (
                        <NavLink key={to} to={to} className={({ isActive }) => cx(
                            'flex flex-col items-center justify-center gap-1 h-16 px-1 text-xs', FOCUS, 'focus-visible:ring-inset',
                            isActive ? 'text-brand font-bold' : 'text-gray-600 font-medium',
                        )}>
                            <span className="relative">
                                <Icon className="w-5 h-5" aria-hidden="true" />
                                <WinCount count={count} className="absolute -top-2 start-3" />
                            </span>
                            <span className="truncate max-w-full">{label}</span>
                        </NavLink>
                    ))}
                    <button type="button" onClick={() => setMenuOpen(true)} aria-haspopup="dialog"
                        className={cx('flex flex-col items-center justify-center gap-1 h-16 px-1 text-xs', FOCUS, 'focus-visible:ring-inset',
                            inMenu ? 'text-brand font-bold' : 'text-gray-600 font-medium')}>
                        <FiMenu className="w-5 h-5" aria-hidden="true" />
                        {t('nav.menu')}
                    </button>
                </div>
            </nav>

            {menuOpen && (
                <Modal title={companyName || t('nav.menu')} size="sm" closeLabel={t('common.closeMenu')} onClose={() => setMenuOpen(false)}>
                    <nav aria-label={t('nav.menu')} className="-mx-2">
                        {sections.map(({ to, label, icon: Icon, count }) => (
                            <NavLink key={to} to={to} className={({ isActive }) => cx(
                                'flex items-center gap-3 h-12 px-3 rounded-xl text-base', FOCUS,
                                isActive ? 'bg-brand-50 text-brand font-semibold' : 'text-gray-700 hover:bg-gray-50',
                            )}>
                                <Icon className="w-5 h-5" aria-hidden="true" />
                                {label}
                                <WinCount count={count} className="ms-auto" />
                            </NavLink>
                        ))}
                    </nav>
                    <div className="mt-3 pt-3 border-t border-gray-100 flex items-center justify-between">
                        <LanguageToggle />
                        <Button variant="ghost" onClick={handleLogout}>
                            <FiLogOut className="w-4 h-4 rtl:-scale-x-100" aria-hidden="true" />
                            {t('nav.logout')}
                        </Button>
                    </div>
                </Modal>
            )}
        </>
    );
};

export default Navbar;
