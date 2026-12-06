/**
 * LLM tool definitions for searching, streaming, and saving background videos via self-managed yt-dlp.
 */

import type { ToolDef } from './llmClient';

export function getVideoToolDefinitions(): ToolDef[] {
  return [
    {
      type: 'function',
      function: {
        name: 'search_video',
        description:
          'Search YouTube for ambient scenes, music videos, or clips using the host yt-dlp binary. Returns titles, channels, durations, and URLs. Use set_video_wallpaper with one of the returned URLs to play it as the desktop background.',
        parameters: {
          type: 'object',
          properties: {
            query: {
              type: 'string',
              description: 'Search query (e.g. "rainy cyberpunk night ambient loop")',
            },
            limit: {
              type: 'number',
              description: 'Max results to return (1-10, default 5)',
            },
          },
          required: ['query'],
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'list_video_library',
        description:
          'List full videos already saved in the local Video Library. Pass a returned url straight to set_video_wallpaper for instant offline 1080p playback.',
        parameters: {
          type: 'object',
          properties: {},
        },
      },
    },
    {
      type: 'function',
      function: {
        name: 'set_video_wallpaper',
        description:
          'Set a video (YouTube URL, saved library URL, or direct .mp4/.webm URL) as the live 1080p desktop background wallpaper. Streams full-length instantly ad-free by default; set save_to_library=true only when the user wants to download and keep the full video in their local library. Audio is muted unless the user enabled "Allowed to play background audio" on the character card. Set loop=false for one-shot videos that revert to the default wallpaper when finished.',
        parameters: {
          type: 'object',
          properties: {
            url: {
              type: 'string',
              description:
                'YouTube video URL from search_video, library URL, or direct video file URL',
            },
            loop: {
              type: 'boolean',
              description:
                'Whether to loop continuously (default true). If false, reverts to default wallpaper when the video ends.',
            },
            save_to_library: {
              type: 'boolean',
              description:
                'Download and save the full video into the local Video Library for instant offline reuse later (default false: streams live instantly).',
            },
          },
          required: ['url'],
        },
      },
    },
  ];
}
