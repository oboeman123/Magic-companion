// ThemeParks.wiki key. Live data and hours work without one; anonymous history is limited to the API's published window.
// Leave this empty on a public site (such as Netlify): anything placed here can be read by everyone who opens the page.
const API_KEY = "";
const BASE = "https://api.themeparks.wiki/v1";

const PARKS = [
  { id: "75ea578a-adc8-4116-a54d-dccb60765ef9", name: "Magic Kingdom", slug: "magic-kingdom", key: "mk", code: "MK", icon: "🏰", theme: "castle", tagline: "Where the magic begins", history: "Opened in 1971, Magic Kingdom brought the classic Disney castle park experience to Florida and became the heart of Walt Disney World." },
  { id: "47f90d2c-e191-4239-a466-5892ef59a88b", name: "EPCOT", slug: "epcot", key: "ep", code: "EP", icon: "🌐", theme: "world", tagline: "A world of discovery", history: "Opened in 1982, EPCOT began as a celebration of innovation and world cultures, blending future-focused attractions with an international showcase." },
  { id: "288747d1-8b4f-4a64-867e-ea7c9b27bad8", name: "Hollywood Studios", slug: "hollywood-studios", key: "hs", code: "HS", icon: "🎬", theme: "studio", tagline: "Step into the stories", history: "Opened in 1989 as Disney-MGM Studios, this park evolved from a working-studio theme into a celebration of movies, stories and immersive worlds." },
  { id: "1c84a229-8862-4648-9c71-378ddd2c7693", name: "Animal Kingdom", slug: "animal-kingdom", key: "ak", code: "AK", icon: "🌿", theme: "wild", tagline: "Adventure is out there", history: "Opened in 1998, Animal Kingdom combines a zoological park with immersive lands, conservation storytelling and attractions inspired by the natural world." }
];

// Popularity: [keyword in the ride name, overall rank from the combined ranking, display name]
const POP = {
  "75ea578a-adc8-4116-a54d-dccb60765ef9": [
    ["haunted mansion",4,"Haunted Mansion"],["pirates of the caribbean",7,"Pirates of the Caribbean"],
    ["big thunder",9,"Big Thunder Mountain Railroad"],["tron",10,"TRON Lightcycle / Run"],
    ["space mountain",11,"Space Mountain"],["seven dwarfs",17,"Seven Dwarfs Mine Train"],
    ["tianas",18,"Tiana’s Bayou Adventure"],["jungle cruise",20,"Jungle Cruise"],
    ["peter pan",24,"Peter Pan’s Flight"],["peoplemover",25,"PeopleMover"],
    ["buzz lightyear",28,"Buzz Lightyear’s Space Ranger Spin"],["winnie the pooh",29,"Many Adventures of Winnie the Pooh"],
    ["small world",31,"It’s a Small World"],["dumbo",34,"Dumbo the Flying Elephant"]],
  "47f90d2c-e191-4239-a466-5892ef59a88b": [
    ["cosmic rewind",3,"Guardians of the Galaxy: Cosmic Rewind"],["soarin",12,"Soarin’"],["test track",15,"Test Track"],
    ["ratatouille",21,"Remy’s Ratatouille Adventure"],["frozen ever after",22,"Frozen Ever After"],
    ["living with the land",26,"Living with the Land"],["seas with nemo",30,"The Seas with Nemo & Friends"],
    ["gran fiesta",32,"Gran Fiesta Tour"],["journey into imagination",35,"Journey Into Imagination"]],
  "288747d1-8b4f-4a64-867e-ea7c9b27bad8": [
    ["rise of the resistance",1,"Star Wars: Rise of the Resistance"],["tower of terror",6,"Tower of Terror"],
    ["runaway railway",13,"Mickey & Minnie’s Runaway Railway"],["slinky dog",14,"Slinky Dog Dash"],
    ["toy story mania",16,"Toy Story Mania!"],["smugglers run",19,"Millennium Falcon: Smugglers Run"],
    ["star tours",23,"Star Tours"]],
  "1c84a229-8862-4648-9c71-378ddd2c7693": [
    ["flight of passage",2,"Avatar Flight of Passage"],["expedition everest",5,"Expedition Everest"],
    ["kilimanjaro",8,"Kilimanjaro Safaris"],["navi river journey",27,"Na’vi River Journey"],
    ["kali river",33,"Kali River Rapids"]]
};

const $ = id => document.getElementById(id);
const data = {};          // parkId -> { rides, err }
let fetchedAt = null, loading = false, allFailed = null;
let wx = null, wxErr = null, wxAt = 0, wxBusy = null;

