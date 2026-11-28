import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { LoginPage, SignupPage } from '../src/features/auth/AuthPages';

function setup() {
  const router = createMemoryRouter([{ path: '/login', element: <LoginPage /> }, { path: '/', element: <p>Signed in home</p> }], { initialEntries: ['/login'] });
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
}

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

afterEach(() => vi.unstubAllGlobals());

/** The sign-in page also asks whether companies may sign up; every other call gets `login`. */
const server = (login: () => Response, signupEnabled = true) =>
  vi.fn((url: string) => Promise.resolve(url === '/api/auth/signup' ? json(200, { enabled: signupEnabled, trialDays: 14 }) : login()));
const loginCalls = (f: ReturnType<typeof server>) => f.mock.calls.filter(([url]) => url !== '/api/auth/signup') as unknown as Array<[string, RequestInit & { headers: Record<string, string> }]>;

describe('LoginPage', () => {
  it('shows the server error and stays on the page when credentials are wrong', async () => {
    const fetchMock = server(() => json(401, { error: { code: 'UNAUTHORIZED', message: 'Invalid email or password' } }));
    vi.stubGlobal('fetch', fetchMock);
    setup();
    await userEvent.type(screen.getByLabelText(/email/i), 'someone@toprock.example');
    await userEvent.type(screen.getByLabelText(/Password/), 'wrong');
    await userEvent.click(screen.getByRole('button', { name: /Sign in/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Invalid email or password');
    const [url, init] = loginCalls(fetchMock)[0];
    expect(url).toBe('/api/auth/login');
    expect(init.headers['X-Requested-With']).toBe('toprock');
    expect(init.credentials).toBe('include');
  });

  it('navigates home after a successful sign-in', async () => {
    vi.stubGlobal('fetch', server(() => json(200, { mfaRequired: false })));
    setup();
    await userEvent.type(screen.getByLabelText(/email/i), 'someone@toprock.example');
    await userEvent.type(screen.getByLabelText(/Password/), 'right');
    await userEvent.click(screen.getByRole('button', { name: /Sign in/ }));
    expect(await screen.findByText('Signed in home')).toBeInTheDocument();
  });

  it('offers new companies a sign-up link only when sign-up is open', async () => {
    vi.stubGlobal('fetch', server(() => json(200, {})));
    setup();
    expect(await screen.findByRole('link', { name: 'Create a company account' })).toHaveAttribute('href', '/signup');
  });

  it('hides the sign-up link when the operator turned sign-up off', async () => {
    const f = server(() => json(200, {}), false);
    vi.stubGlobal('fetch', f);
    setup();
    await vi.waitFor(() => expect(f).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByRole('link', { name: 'Create a company account' })).toBeNull();
  });
});

describe('SignupPage', () => {
  it('creates the company account and opens Projects', async () => {
    const f = vi.fn((url: string, init?: RequestInit) => Promise.resolve(url === '/api/auth/signup' && (!init?.method || init.method === 'GET') ? json(200, { enabled: true, trialDays: 14 }) : json(201, { ok: true })));
    vi.stubGlobal('fetch', f);
    const router = createMemoryRouter([{ path: '/signup', element: <SignupPage /> }, { path: '/projects', element: <p>Projects home</p> }], { initialEntries: ['/signup'] });
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <RouterProvider router={router} />
      </QueryClientProvider>,
    );
    expect(await screen.findByText('Free for 14 days. No card needed.')).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText(/Company name/), 'Sri Balaji Builders');
    await userEvent.type(screen.getByLabelText(/Your name/), 'Lakshmi R');
    await userEvent.type(screen.getByLabelText(/Work email/), 'lakshmi@sribalaji.example');
    await userEvent.type(screen.getByLabelText(/^Password/), 'Strong-Pass-123');
    await userEvent.type(screen.getByLabelText(/Confirm password/), 'Strong-Pass-123');
    await userEvent.click(screen.getByRole('button', { name: 'Create company account' }));
    expect(await screen.findByText('Projects home')).toBeInTheDocument();
    const post = f.mock.calls.find(([, init]) => init?.method === 'POST')!;
    expect(JSON.parse(String(post[1]!.body))).toEqual({ companyName: 'Sri Balaji Builders', name: 'Lakshmi R', email: 'lakshmi@sribalaji.example', password: 'Strong-Pass-123' });
  });
});
