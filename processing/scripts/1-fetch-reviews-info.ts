import type {
  SteamAppInfoResponse,
  SteamReviewsResponse,
} from 'processing/types';
import { games } from '../config.ts';

const getReviewsForApp = async (appId: string, cursor: string) => {
  const response = await fetch(
    `https://store.steampowered.com/appreviews/${appId}?json=1` +
      `&num_per_page=100` +
      `&cursor=${encodeURIComponent(cursor)}`,
  );

  const data = (await response.json()) as SteamReviewsResponse;
  return data;
};

const getInfoForApp = async (appId: string) => {
  const url = `https://store.steampowered.com/api/appdetails?appids=${appId}&cc=us`;
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`HTTP error! Status: ${response.status}`);
  }
  const reply = (await response.json()) as {
    [appId: string]: SteamAppInfoResponse;
  };
  const appInfo = reply[appId];
  if (appInfo?.success && appInfo?.data) {
    return appInfo.data;
  }
  return null;
};

const reviewsDir = `${import.meta.dirname}/../../data/reviews`;
const infoDir = `${import.meta.dirname}/../../data/info`;
await Bun.$`mkdir -p ${reviewsDir} ${infoDir}`;

for (const game of games) {
  console.log(`Fetching data for ${game.name} (${game.appId})...`);

  // Fetch reviews
  const reviewData = await getReviewsForApp(game.appId, '*');
  if (!reviewData.success) {
    console.error(`Failed to fetch reviews for ${game.name}`);
  } else {
    console.log(`Got ${reviewData.reviews.length} reviews for ${game.name}`);
    const reviewsPath = `${reviewsDir}/${game.appId}.json`;
    await Bun.write(reviewsPath, JSON.stringify(reviewData.reviews, null, 2));
    console.log(`Saved reviews to ${reviewsPath}`);
  }

  // Fetch app info
  const info = await getInfoForApp(game.appId);
  if (!info) {
    console.error(`Failed to fetch info for ${game.name}`);
  } else {
    const infoPath = `${infoDir}/${game.appId}.json`;
    await Bun.write(infoPath, JSON.stringify(info, null, 2));
    console.log(`Saved info to ${infoPath}`);
  }
}

console.log('Done!');
