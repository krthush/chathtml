# ChatHTML - AI-Powered HTML Editor

An intuitive AI-powered HTML editor designed for non-technical users to build beautiful landing pages, newsletters, and email templates.

## Features

- **AI Chat Interface**: Communicate with an AI assistant to generate and modify HTML code
- **Image Upload**: Upload images that are automatically hosted and embedded in your HTML
- **Live Code Editor**: Monaco Editor (VS Code's editor) with syntax highlighting and auto-formatting
- **Editable Preview**: Click to edit text directly in the preview - changes sync back to the code editor
- **Real-time Preview**: Instant preview of your HTML changes with mobile/desktop view modes
- **Modern UI**: Beautiful gradient-based design with excellent contrast and readability

## Tech Stack

- **Next.js 16** (App Router)
- **TypeScript**
- **Tailwind CSS v4**
- **Vercel AI SDK** (with OpenAI integration)
- **Vercel Blob Storage** (for image uploads)
- **Monaco Editor** (VS Code editor)
- **Lucide React** (Icons)

## Getting Started

### 1. Install Dependencies

```bash
npm install
```

### 2. Set Up Environment Variables

Create a `.env.local` (or `.env`) file in the root directory and add your environment variables:

```env
SITE_PASSWORD=your-site-password
OPENAI_API_KEY=sk-your-openai-api-key-here
ANTHROPIC_API_KEY=sk-ant-your-anthropic-api-key-here
BLOB_READ_WRITE_TOKEN=your-vercel-blob-token
```

**Models:**
- **GPT-6 Luna** (`gpt-6-luna`, default) — OpenAI (`OPENAI_API_KEY`)
- **GPT-6.2 Sol** (`gpt-6.2-sol`) — OpenAI (`OPENAI_API_KEY`)
- **Claude Fable 5.2** (`claude-fable-5-2`) — Anthropic (`ANTHROPIC_API_KEY`)

**Password Protection:**
Set `SITE_PASSWORD` to require a password before accessing the site or any API routes. Changing `SITE_PASSWORD` immediately invalidates existing sessions.

**Vercel Blob Storage (OIDC / Local Dev):**
1. Go to [Vercel Dashboard](https://vercel.com/dashboard) → Storage → your Blob store
2. Enable OIDC on the connected project (`@vercel/blob` `^2.9.0` supports OIDC automatically with no code changes — Vercel injects `BLOB_STORE_ID` and `VERCEL_OIDC_TOKEN`)
3. For local development, run `vercel env pull` (or set `BLOB_READ_WRITE_TOKEN` in `.env.local`)

### 3. Run the Development Server

```bash
npm run dev
```

Open [http://localhost:3000](http://localhost:3000) with your browser to see the application.

## How to Use

1. **Chat with AI**: Type your request in the chat interface (e.g., "Create a landing page for a coffee shop")
2. **Upload Images**: Click the image icon to upload images. They'll be automatically hosted and available for use
3. **AI Generates Code**: The AI will generate HTML code with your images and automatically update the editor
4. **Edit in Code**: Manually edit the code in the middle panel using the Monaco editor
5. **Edit in Preview**: Click anywhere in the preview to edit text directly! The preview is naturally editable
6. **Save Changes**: After editing in preview, click "Save" to update the code editor (or "Discard" to undo with Ctrl+Z)
7. **View Modes**: Test your page in mobile or desktop preview modes

## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js) - your feedback and contributions are welcome!

## Deploy on Vercel

The easiest way to deploy your Next.js app is to use the [Vercel Platform](https://vercel.com/new?utm_medium=default-template&filter=next.js&utm_source=create-next-app&utm_campaign=create-next-app-readme) from the creators of Next.js.

Check out our [Next.js deployment documentation](https://nextjs.org/docs/app/building-your-application/deploying) for more details.
