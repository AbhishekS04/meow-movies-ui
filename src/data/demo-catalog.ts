import type { Movie, PreloadData } from "@/data/movies";
import { tmdbImageUrl } from "@/lib/tmdb-images";

/** Verified TMDB file_path values (from /movie/{id} API). */
function m(
  id: string,
  title: string,
  year: number,
  rating: number,
  genres: string[],
  description: string,
  backdropPath: string,
  posterPath: string,
  runtime = "2h 0m",
  language = "English",
  country = "United States",
): Movie {
  return {
    id,
    title,
    year,
    runtime,
    rating,
    maturity: "PG-13",
    genres,
    description,
    backdrop: tmdbImageUrl(backdropPath, "w1280"),
    poster: tmdbImageUrl(posterPath, "w500"),
    cast: [],
    director: "",
    language,
    country,
    studio: "",
  };
}

const DEMO_MOVIES: Movie[] = [
  m(
    "550",
    "Fight Club",
    1999,
    8.4,
    ["Drama", "Thriller"],
    "An insomniac office worker and a devil-may-care soap maker form an underground fight club.",
    "/xRyINp9KfMLVjRiO5nCsoRDdvvF.jpg",
    "/jSziioSwPVrOy9Yow3XhWIBDjq1.jpg",
    "2h 19m",
  ),
  m(
    "27205",
    "Inception",
    2010,
    8.4,
    ["Action", "Sci-Fi"],
    "A thief who steals corporate secrets through dream-sharing technology is offered a chance at redemption.",
    "/8ZTVqvKDQ8emSGUEMjsS4yHAwrp.jpg",
    "/xlaY2zyzMfkhk0HSC5VUwzoZPU1.jpg",
    "2h 28m",
  ),
  m(
    "155",
    "The Dark Knight",
    2008,
    9.0,
    ["Action", "Crime"],
    "Batman raises the stakes in his war on crime with the help of Lt. Gordon and District Attorney Harvey Dent.",
    "/cfT29Im5VDvjE0RpyKOSdCKZal7.jpg",
    "/qJ2tW6WMUDux911r6m7haRef0WH.jpg",
    "2h 32m",
  ),
  m(
    "157336",
    "Interstellar",
    2014,
    8.5,
    ["Adventure", "Sci-Fi"],
    "A team of explorers travel through a wormhole in space in an attempt to ensure humanity's survival.",
    "/2ssWTSVklAEc98frZUQhgtGHx7s.jpg",
    "/yQvGrMoipbRoddT0ZR8tPoR7NfX.jpg",
    "2h 49m",
  ),
  m(
    "680",
    "Pulp Fiction",
    1994,
    8.5,
    ["Crime", "Drama"],
    "The lives of two mob hitmen, a boxer, and a pair of diner bandits intertwine in four tales of violence.",
    "/suaEOtk1N1sgg2MTM7oZd2cfVp3.jpg",
    "/vQWk5YBFWF4bZaofAbv0tShwBvQ.jpg",
    "2h 34m",
  ),
  m(
    "13",
    "Forrest Gump",
    1994,
    8.5,
    ["Drama", "Romance"],
    "The presidencies of Kennedy and Johnson, the Vietnam War, and other history unfold through one man's life.",
    "/66Kn4XWhkuPkJxOJyPEx4U2CUfN.jpg",
    "/Cw4hIUIAmSYfK9QfaUW5igp9La.jpg",
    "2h 22m",
  ),
  m(
    "238",
    "The Godfather",
    1972,
    8.7,
    ["Crime", "Drama"],
    "The aging patriarch of an organized crime dynasty transfers control to his reluctant son.",
    "/tSPT36ZKlP2WVHJLM4cQPLSzv3b.jpg",
    "/3bhkrj58Vtu7enYsRolD1fZdja1.jpg",
    "2h 55m",
  ),
  m(
    "424",
    "Schindler's List",
    1993,
    8.6,
    ["Drama", "History"],
    "In German-occupied Poland during World War II, industrialist Oskar Schindler gradually becomes concerned for his Jewish workforce.",
    "/zb6fM1CX41D9rF9hdgclu0peUmy.jpg",
    "/sF1U4EUQS8YHUYjNl3pMGNIQyr0.jpg",
    "3h 15m",
  ),
  m(
    "122",
    "The Lord of the Rings: The Return of the King",
    2003,
    8.5,
    ["Fantasy", "Adventure"],
    "Gandalf and Aragorn lead the World of Men against Sauron's army to draw his gaze from Frodo and Sam.",
    "/2u7zbn8EudG6kLlBzUYqP8RyFU4.jpg",
    "/rCzpDGLbOoPwLjy3OAm5NUPOTrC.jpg",
    "3h 21m",
  ),
  m(
    "120",
    "The Lord of the Rings: The Fellowship of the Ring",
    2001,
    8.4,
    ["Fantasy", "Adventure"],
    "A meek Hobbit from the Shire and eight companions set out on a journey to destroy the powerful One Ring.",
    "/a0lfia8tk8ifkrve0Tn8wkISUvs.jpg",
    "/6oom5QYQ2yQTMJIbnvbkBL9cHo6.jpg",
    "2h 58m",
  ),
  m(
    "603",
    "The Matrix",
    1999,
    8.2,
    ["Action", "Sci-Fi"],
    "A computer hacker learns about the true nature of reality and his role in the war against its controllers.",
    "/tlm8UkiQsitc8rSuIAscQDCnP8d.jpg",
    "/aOIuZAjPaRIE6CMzbazvcHuHXDc.jpg",
    "2h 16m",
  ),
  m(
    "496243",
    "Parasite",
    2019,
    8.5,
    ["Thriller", "Drama"],
    "Greed and class discrimination threaten the newly formed symbiotic relationship between the wealthy Park family and the destitute Kim clan.",
    "/TU9NIjwzjoKPwQHoHshkFcQUCG.jpg",
    "/7IiTTgloJzvGI1TAYymCfbfl3vT.jpg",
    "2h 12m",
  ),
  m(
    "872906",
    "Jawan",
    2023,
    7.2,
    ["Action", "Thriller"],
    "A high-octane action thriller outlining the emotional journey of a man who is set to rectify the wrongs in society.",
    "/jFt1gS4BGHlK8xt76Y81Alp4dbt.jpg",
    "/jFt1gS4BGHlK8xt76Y81Alp4dbt.jpg",
    "2h 49m",
    "Hindi",
    "India",
  ),
  m(
    "1112426",
    "Stree 2",
    2024,
    7.0,
    ["Comedy", "Horror"],
    "After the events of Stree, the town of Chanderi is being haunted again by a headless entity called Sarkata.",
    "/nfnhwfUEFuSOxxf4jDdBlY6Lccw.jpg",
    "/nfnhwfUEFuSOxxf4jDdBlY6Lccw.jpg",
    "2h 27m",
    "Hindi",
    "India",
  ),
  m(
    "784651",
    "Fighter",
    2024,
    6.8,
    ["Action", "Thriller"],
    "Top IAF aviators come together to form an elite unit called Air Dragons to protect the nation.",
    "/zqFuriKJ6pYDvf72kXNLONnuE8k.jpg",
    "/zqFuriKJ6pYDvf72kXNLONnuE8k.jpg",
    "2h 46m",
    "Hindi",
    "India",
  ),
  m(
    "781732",
    "Animal",
    2023,
    6.5,
    ["Action", "Crime", "Drama"],
    "A toxic father-son relationship triggers a trail of violence, bloodshed and vengeance.",
    "/hr9rjR3J0xBBKmlJ4n3gHId9ccx.jpg",
    "/hr9rjR3J0xBBKmlJ4n3gHId9ccx.jpg",
    "3h 24m",
    "Hindi",
    "India",
  ),
];

export const DEMO_BOLLYWOOD_IDS = ["872906", "1112426", "784651", "781732"];

export function getDemoMovieById(id: string): Movie | undefined {
  return DEMO_MOVIES.find((m) => m.id === id);
}

export function getDemoCatalog(): PreloadData {
  const ids = DEMO_MOVIES.map((x) => x.id);
  const flexIds = ids.filter((id) => !DEMO_BOLLYWOOD_IDS.includes(id));

  // Exactly 5 hero movies: at least 2 Bollywood movies, 3 flex slots [Flex, Bolly, Flex, Bolly, Flex]
  const featured = [
    flexIds[0],
    DEMO_BOLLYWOOD_IDS[0],
    flexIds[1],
    DEMO_BOLLYWOOD_IDS[1],
    flexIds[2],
  ];

  const trending = [
    flexIds[0],
    DEMO_BOLLYWOOD_IDS[0],
    flexIds[1],
    DEMO_BOLLYWOOD_IDS[1],
    ...flexIds.slice(2),
    ...DEMO_BOLLYWOOD_IDS.slice(2),
  ];
  const popular = [...ids].reverse();
  const topRated = [...DEMO_MOVIES].sort((a, b) => b.rating - a.rating).map((x) => x.id);

  return {
    movies: DEMO_MOVIES,
    featured,
    genres: ["Action", "Drama", "Sci-Fi", "Thriller", "Fantasy", "Crime", "Comedy", "Horror"],
    rows: [
      { title: "Trending This Week", ids: trending },
      { title: "Latest in Bollywood", ids: DEMO_BOLLYWOOD_IDS },
      { title: "Popular Right Now", ids: popular },
      { title: "Top Rated of All Time", ids: topRated },
      {
        title: "Sci-Fi Picks",
        ids: ids.filter((id) => DEMO_MOVIES.find((m) => m.id === id)?.genres.includes("Sci-Fi")),
      },
      {
        title: "Drama Essentials",
        ids: ids.filter((id) => DEMO_MOVIES.find((m) => m.id === id)?.genres.includes("Drama")),
      },
    ],
  };
}
