import type { User } from 'firebase/auth';
export function Pengaturan({ user }: { user: User }) { return <main className="app-main"><h1>{user.email}</h1></main>; }
