// What a unit of the lesson path is about. The words of a unit and the texts,
// sentences and talks made for it all follow the topic.
// data/topics.json refers to these by position, so new ones go at the end.

export const TOPICS = {
  people: { title: 'Meeting people', about: 'meeting people, friends, feelings and introductions' },
  home: { title: 'Home and family', about: 'home, family and everyday life in the house' },
  food: { title: 'Food and drink', about: 'food, drink, cooking and restaurants' },
  city: { title: 'Around town', about: 'the city, its streets and buildings, and finding the way' },
  travel: { title: 'Travel', about: 'trips, trains, planes and other countries' },
  nature: { title: 'Nature and weather', about: 'nature, animals and the weather' },
  school: { title: 'School and study', about: 'school, studying, books and languages' },
  work: { title: 'Work', about: 'jobs, offices and working life' },
  shopping: { title: 'Shopping', about: 'shops, prices, money and clothes' },
  health: { title: 'Body and health', about: 'the body, feeling well or ill, and seeing a doctor' },
  time: { title: 'Days and times', about: 'time, dates, daily routines and plans' },
  fun: { title: 'Free time', about: 'music, films, sport, games and hobbies' },
  society: { title: 'News and society', about: 'news, laws, politics and society' },
  science: { title: 'Science and technology', about: 'science, computers and technology' },
  app: { title: 'Words of this app', about: 'using an app: its buttons, lessons and settings' },
} as const;

export type Topic = keyof typeof TOPICS;
export const TOPIC_NAMES = Object.keys(TOPICS) as Topic[];
