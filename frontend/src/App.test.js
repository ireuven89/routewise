import { render, screen, waitFor } from '@testing-library/react';
import fs from 'fs';
import path from 'path';
import App from './App';
import { PRIVATE_PAGES, PUBLIC_PAGES } from './seo';

const openAt = (url) => {
  window.history.pushState({}, '', url);
  return render(<App />);
};

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem('language', 'en');
});

test('shows a signed-out visitor the public home page', async () => {
  openAt('/');
  expect(await screen.findByRole('heading', { level: 1, name: /Find an electrician, plumber/ })).toBeInTheDocument();
  expect(screen.getByRole('link', { name: 'Find a professional' })).toHaveAttribute('href', '/find-service');
  expect(screen.getByRole('link', { name: /Plumber/ })).toHaveAttribute('href', '/find-service?service=plumbing');
  expect(screen.getByRole('link', { name: 'Sign up your business' })).toHaveAttribute('href', '/register');
  expect(document.title).toBe('Find an electrician, plumber or AC technician near you | RouteWise');
});

test('takes a signed-in business from / to its dashboard', async () => {
  localStorage.setItem('token', 'tok');
  openAt('/');
  await waitFor(() => expect(window.location.pathname).not.toBe('/'));
  expect(screen.queryByText('Find a professional')).not.toBeInTheDocument();
});

test('sends a signed-out visitor from a private page to the login page', async () => {
  openAt('/dashboard');
  expect(await screen.findByText('Welcome back')).toBeInTheDocument();
  expect(document.title).toBe('Business login | RouteWise');
});

test('says when a page does not exist', async () => {
  openAt('/no-such-page');
  expect(await screen.findByRole('heading', { name: 'We could not find this page' })).toBeInTheDocument();
  expect(document.title).toBe('Page not found | RouteWise');
});

test('login and sign-up forms are never served before the app is ready', () => {
  ['/login', '/register'].forEach((p) => expect(PUBLIC_PAGES.find((x) => x.path === p).body).toBeUndefined());
});

// A page missing from these lists would answer 404 on the live site, or show up in Google.
test('every page is either public, or rewritten and kept out of search engines', () => {
  const source = fs.readFileSync(path.join(__dirname, 'App.js'), 'utf8');
  const routes = [...source.matchAll(/path="([^"]+)"/g)].map((m) => m[1]).filter((p) => p !== '*');
  expect(routes.sort()).toEqual([...PUBLIC_PAGES.map((p) => p.path), ...Object.keys(PRIVATE_PAGES)].sort());

  const vercel = JSON.parse(fs.readFileSync(path.join(__dirname, '../vercel.json'), 'utf8'));
  // "/:page(a|b)" lists a and b.
  const covered = (rules) => rules.flatMap(({ source: s }) => {
    const list = /^\/:page\((.+)\)$/.exec(s);
    return list ? list[1].split('|').map((p) => `/${p}`) : [s];
  });
  const noindex = vercel.headers.filter((h) => h.headers.some((x) => x.key === 'X-Robots-Tag' && x.value === 'noindex'));
  Object.keys(PRIVATE_PAGES).forEach((page) => {
    expect(covered(vercel.rewrites)).toContain(page);
    expect(covered(noindex)).toContain(page);
  });
  PUBLIC_PAGES.forEach(({ path: page }) => expect(covered(noindex)).not.toContain(page));
});
