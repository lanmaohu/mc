import { checkFeiyuLandmarks } from './feiyuLandmarkInstall.js';

const [option, directory, extra] = process.argv.slice(2);
if (option !== '--save-dir' || !directory || extra !== undefined) {
  console.error('Usage: node scripts/server/feiyuLandmarkPreflight.js --save-dir /absolute/save/directory');
  process.exitCode = 1;
} else {
  try {
    const result = checkFeiyuLandmarks(directory);
    console.log(JSON.stringify(result, null, 2));
    if (result.status === 'conflict') process.exitCode = 1;
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
