import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { leadsAPI } from '../api/client';
import usePolling from '../hooks/usePolling';
import { useAuth } from './AuthContext';

export const LEADS_POLL_MS = 30000;

// Pages open to everyone: an expired login must not interrupt a customer there.
const PUBLIC_PATHS = /^\/(login|register|find-service)(\/|$)/;

// results: decided leads (won or not chosen). wins: the won ones nobody acknowledged yet.
// newWins grows each time a win arrives while the app is open (see useOnNewWin).
const LeadResultsContext = createContext({ results: [], wins: [], newWins: 0, acknowledge: async () => {}, refresh: async () => {} });

const isNewWin = (r) => r.won && !r.seen;

export const LeadResultsProvider = ({ children }) => {
    const { user, organization } = useAuth();
    const { pathname } = useLocation();
    const enabled = !!user && !PUBLIC_PATHS.test(pathname);
    const orgId = organization?.id;

    const [results, setResults] = useState([]);
    const [newWins, setNewWins] = useState(0);
    const known = useRef(null); // ids of wins already shown; null before the first load
    const request = useRef(0); // only the latest request may update the screen

    const load = useCallback(async () => {
        const id = ++request.current;
        try {
            const res = await leadsAPI.getResults();
            if (id !== request.current) return;
            const next = res.data.results || [];
            const ids = next.filter(isNewWin).map((r) => r.request_id);
            if (known.current && ids.some((i) => !known.current.has(i))) setNewWins((n) => n + 1);
            known.current = new Set(ids);
            setResults(next);
        } catch (error) {
            // Keep showing what we have; the next poll tries again.
            console.error('Failed to load lead results:', error);
        }
    }, []);

    useEffect(() => {
        request.current++;
        known.current = null;
        setResults([]);
        if (enabled) load();
    }, [enabled, orgId, load]);

    usePolling(load, LEADS_POLL_MS, enabled);

    const acknowledge = useCallback(async (requestId) => {
        await leadsAPI.markSeen(requestId);
        request.current++; // an answer already on its way would bring the alert back
        setResults((list) => list.map((r) => (r.request_id === requestId ? { ...r, seen: true } : r)));
    }, []);

    const value = useMemo(
        () => ({ results, wins: results.filter(isNewWin), newWins, acknowledge, refresh: load }),
        [results, newWins, acknowledge, load],
    );
    return <LeadResultsContext.Provider value={value}>{children}</LeadResultsContext.Provider>;
};

export const useLeadResults = () => useContext(LeadResultsContext);

// Runs fn when a customer chooses this business while the page is open (its new job and
// customer aren't in lists loaded earlier).
export const useOnNewWin = (fn) => {
    const { newWins } = useLeadResults();
    const handled = useRef(newWins);
    const latest = useRef(fn);
    useEffect(() => { latest.current = fn; });
    useEffect(() => {
        if (handled.current === newWins) return;
        handled.current = newWins;
        latest.current();
    }, [newWins]);
};
