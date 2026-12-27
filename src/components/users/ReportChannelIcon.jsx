import { Mail, Send } from 'lucide-react';

export default function ReportChannelIcon({ channel, className = '' }) {
  if (channel === 'email') return <Mail className={className} aria-hidden="true"/>;
  if (channel === 'telegram') return <Send className={className} aria-hidden="true"/>;
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true"><path d="M20.5 11.6a8.5 8.5 0 0 1-12.6 7.5L3 20.5l1.4-4.8a8.5 8.5 0 1 1 16.1-4.1Z"/><path d="m8.1 7.2 1.3-.2 1.2 2.5-.9 1.1a8.4 8.4 0 0 0 3.5 3.4l1.1-.9 2.5 1.2-.2 1.3c-.1.7-.8 1.2-1.5 1.1-4.2-.6-7.7-4-8.3-8.1-.1-.7.5-1.3 1.3-1.4Z"/></svg>;
}
