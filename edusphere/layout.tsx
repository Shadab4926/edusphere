import './globals.css';
export const metadata = { title: 'EduSphere', description: 'Coaching institute management' };
export default function Layout({ children }: { children: React.ReactNode }) {
  return <html lang="en"><body>{children}</body></html>;
}
