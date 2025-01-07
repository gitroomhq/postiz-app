// import { FFmpeg } from '@ffmpeg/ffmpeg';
// import { fetchFile, toBlobURL } from '@ffmpeg/util';
// import { FileData } from '@ffmpeg/ffmpeg/dist/esm/types';
//
// const getFFmpeg = async () => {
//   const ffmpeg = new FFmpeg();
//   const baseURL = 'https://unpkg.com/@ffmpeg/core@0.12.10/dist/umd';
//   await ffmpeg.load({
//     coreURL: await toBlobURL(`${baseURL}/ffmpeg-core.js`, 'text/javascript'),
//     wasmURL: await toBlobURL(`${baseURL}/ffmpeg-core.wasm`, 'application/wasm'),
//   });
//
//   return ffmpeg;
// };
//
// function parseTimestamp(str: string) {
//   // str usually looks like "00:00:15.12"
//   const [hh, mm, ss] = str.split(':');
//   const hours = parseFloat(hh);
//   const minutes = parseFloat(mm);
//   const seconds = parseFloat(ss);
//   return hours * 3600 + minutes * 60 + seconds;
// }
//
// const maxSizeMB = 100,
//   audioBitrateKbps = 128;
// export async function convertVideo(file: File) {
//   const ffmpeg = await getFFmpeg();
//   const inputData = await fetchFile(URL.createObjectURL(file));
//   const currentFileSizeBytes = inputData.length;
//   const maxSizeBytes = maxSizeMB * 1024 * 1024;
//
//   if (currentFileSizeBytes <= maxSizeBytes) {
//     return file;
//   }
//
//   await ffmpeg.writeFile(file.name, inputData);
//
//   let durationSeconds = 0;
//   let lastProgress = 0;
//
//
//   ffmpeg.on('log', ({ type, message }) => {
//     // A typical line with duration might look like:
//     //   "Duration: 00:02:00.00, start: 0.000000, bitrate: 1234 kb/s"
//     // We'll do a simple regex to find "Duration: HH:MM:SS"
//     if (type === 'stderr') {
//       const match = message.match(/Duration:\s+(\d+):(\d+):(\d+(\.\d+)?)/);
//       if (match) {
//         const hours = parseFloat(match[1]);
//         const minutes = parseFloat(match[2]);
//         const seconds = parseFloat(match[3]);
//         durationSeconds = hours * 3600 + minutes * 60 + seconds;
//       }
//
//       const timeMatch = message.match(/time=\s?(\d+:\d+:\d+(\.\d+)?)/);
//       if (timeMatch && durationSeconds > 0) {
//         const currentTime = parseTimestamp(timeMatch[1]);
//         const progress = (currentTime / durationSeconds) * 100;
//         // Only log progress if it changed by >= 1% (to prevent spam)
//         if (progress - lastProgress >= 1) {
//           lastProgress = progress;
//         }
//       }
//     }
//   });
//
//   await ffmpeg.exec([
//     '-i',
//     file.name,
//     '-t',
//     '1', // transcode only 1 second to keep it quick
//     '-f',
//     'null', // output to a null format
//     '/dev/null', // a dummy file in wasm FS
//   ]);
//
//   const maxSizeKbits = maxSizeMB * 8 * 1024; // total Kbits
//   const totalKbps = Math.floor(maxSizeKbits / durationSeconds); // total kb/s
//   const videoBitrateKbps = Math.max(totalKbps - audioBitrateKbps, 100);
//
//   await ffmpeg.exec([
//     '-i',
//     file.name,
//     '-c:v',
//     'libx264',
//     '-b:v',
//     `${videoBitrateKbps}k`,
//     '-c:a',
//     'aac',
//     '-b:a',
//     `${audioBitrateKbps}k`,
//     '-movflags',
//     '+faststart', // optional, helps streaming
//     'output.mp4',
//   ]);
//
//   const data = (await ffmpeg.readFile('output.mp4')) as FileData;
//
//   console.log('Data:', data);
//   // @ts-ignore
//   const blob = new Blob([data.buffer], { type: 'video/mp4' });
//
//   // Create a File from that Blob
//   return new File([blob], file.name, {
//     type: file.type,
//     lastModified: Date.now(),
//   });
// }

export async function convertVideo(file: File) {
}

