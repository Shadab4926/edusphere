import Site, { pages } from '../site';

export const dynamicParams = false;
export const generateStaticParams = () => Object.keys(pages).map(slug => ({ slug }));
export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  return { title: `${pages[slug].title} | EduSphere`, description: pages[slug].summary };
}
export default async function Page({ params }: { params: Promise<{ slug: string }> }) {
  return <Site slug={(await params).slug} />;
}
