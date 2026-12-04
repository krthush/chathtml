import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import Workspace from './components/Workspace';

export const dynamic = 'force-dynamic';

const FALLBACK_HTML = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Newsletter</title>
</head>
<body>
  <h1>Newsletter</h1>
</body>
</html>`;

async function loadDefaultTemplate(): Promise<string> {
  try {
    const filePath = join(process.cwd(), 'templates', 'newsletter.html');
    return await readFile(filePath, 'utf-8');
  } catch (error) {
    console.error('Failed to read default newsletter template:', error);
    return FALLBACK_HTML;
  }
}

interface HomePageProps {
  searchParams: Promise<{ share?: string | string[] }>;
}

export default async function Home({ searchParams }: HomePageProps) {
  const [defaultCode, params] = await Promise.all([
    loadDefaultTemplate(),
    searchParams,
  ]);

  const initialShareId = Array.isArray(params.share)
    ? params.share[0] ?? null
    : params.share ?? null;

  return <Workspace defaultCode={defaultCode} initialShareId={initialShareId} />;
}
