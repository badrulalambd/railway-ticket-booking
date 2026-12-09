import { trainCollection, type ITrain } from "./train.model.ts";


const loadAllTrains = async (): Promise<ITrain[]> => {
    const cursor = trainCollection.find({});
    return cursor.toArray();
}

export default { 
  loadAllTrains
};

//  const fakeTrains: ITrain[] = [
//   {
//     "_id": "675a1b2c3d4e5f6789012345",
//     "name": "Subarna Express",
//     "trainNumber": "701",
//     "type": "Intercity",
//     "fromStation": "Dhaka",
//     "toStation": "Chattogram",
//     "departureTime": "07:00",
//     "arrivalTime": "12:20",
//     "duration": "5h 20m",
//     "distance": 346,
//     "fare": 405,
//     "coaches": [
//       {
//         "name": "AC_B",
//         "type": "AC Berth",
//         "totalSeats": 20
//       },
//       {
//         "name": "SNIGDHA",
//         "type": "AC Chair",
//         "totalSeats": 40
//       },
//       {
//         "name": "SHOVAN",
//         "type": "Shovon",
//         "totalSeats": 60
//       }
//     ],
//     "isActive": true,
//     "createdAt": "2026-12-09T08:00:00.000Z",
//     "updatedAt": "2026-12-09T08:00:00.000Z"
//   },
//   {
//     "_id": "675a1b2c3d4e5f6789012346",
//     "name": "Silk City Express",
//     "trainNumber": "753",
//     "type": "Intercity",
//     "fromStation": "Dhaka",
//     "toStation": "Rajshahi",
//     "departureTime": "14:40",
//     "arrivalTime": "20:15",
//     "duration": "5h 35m",
//     "distance": 343,
//     "fare": 350,
//     "coaches": [
//       {
//         "name": "SNIGDHA",
//         "type": "AC Chair",
//         "totalSeats": 40
//       },
//       {
//         "name": "SHOVAN",
//         "type": "Shovon",
//         "totalSeats": 60
//       }
//     ],
//     "isActive": true,
//     "createdAt": "2026-12-09T08:30:00.000Z",
//     "updatedAt": "2026-12-09T08:30:00.000Z"
//   },
//   {
//     "_id": "675a1b2c3d4e5f6789012347",
//     "name": "Paharika Express",
//     "trainNumber": "719",
//     "type": "Intercity",
//     "fromStation": "Chattogram",
//     "toStation": "Sylhet",
//     "departureTime": "09:00",
//     "arrivalTime": "18:00",
//     "duration": "9h",
//     "distance": 397,
//     "fare": 450,
//     "coaches": [
//       {
//         "name": "AC_B",
//         "type": "AC Berth",
//         "totalSeats": 20
//       },
//       {
//         "name": "SNIGDHA",
//         "type": "AC Chair",
//         "totalSeats": 40
//       },
//       {
//         "name": "SHOVAN",
//         "type": "Shovon",
//         "totalSeats": 60
//       }
//     ],
//     "isActive": true,
//     "createdAt": "2026-12-09T09:00:00.000Z",
//     "updatedAt": "2026-12-09T09:00:00.000Z"
//   }
// ]