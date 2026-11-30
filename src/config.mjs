export const SITE = {
  name: 'OpenKrillion', origin: 'https://krillion.rossmackenzie.co.uk',
  repository: 'https://github.com/bobchomp/krillion1',
  description: 'Play Krillion online with OpenKrillion, an independent open-source daily trivia game. Seven prompts, 25 seconds each. Think rare, dive deeper, and share your score.',
  title: 'Krillion Game — Play Free Daily Trivia | OpenKrillion',
  languages: ['en', 'zh'],
  price: { amount: 0, currency: 'USD', label: 'Free to play', checkout: false },
  rounds: 7, previewSeconds: 3, answerSeconds: 25, maxScore: 700, metresPerPoint: 10,
  models: [],
  features: ['Daily seven-prompt trivia', 'Six rarity tiers', 'Typo correction with confirmation', 'Animated ocean descent', 'Synthesised sound effects', 'Score and depth report', 'Answer review', 'Local history and streaks', 'Shareable results', 'Low-power and colour-blind modes'],
};
export const publicConfig = site => ({ name: site.name, origin: site.origin, repository: site.repository, price: site.price, rounds: site.rounds, previewSeconds: site.previewSeconds, answerSeconds: site.answerSeconds, maxScore: site.maxScore, metresPerPoint: site.metresPerPoint, models: site.models, features: site.features, languages: site.languages });
