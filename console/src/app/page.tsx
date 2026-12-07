import { redirect } from 'next/navigation';

// The console starts with the devices; who is not signed in is sent on from there.
export default function Home() {
  redirect('/geraete');
}
