import { redirect } from 'next/navigation';

// The root has nothing to show: Health is the landing module.
export default function RootPage() {
  redirect('/health');
}
