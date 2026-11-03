/**
 * Short video guides shown under the homepage hero.
 *
 * `youtubeId` is the part after `v=` in a YouTube link
 * (youtube.com/watch?v=THIS_PART) or after `youtu.be/`. Leave it empty until
 * the video is published: the card still shows, and opening it says the video
 * is on its way instead of loading a broken player.
 */
export interface Tutorial {
  id: string;
  title: string;
  /** The title as printed on the thumbnail, for screen readers and the player. */
  titleBn: string;
  thumbnail: string;
  youtubeId: string;
}

export const TUTORIALS: Tutorial[] = [
  {
    id: "hotel-booking",
    title: "How to book a hotel on Tofiza",
    titleBn: "কীভাবে Tofiza-তে হোটেল বুকিং করবেন",
    thumbnail: "/tutorials/hotel.png",
    youtubeId: "KLuTLF3x9sA",
  },
  {
    id: "account-creation",
    title: "How to create your Tofiza account",
    titleBn: "কীভাবে Tofiza-তে অ্যাকাউন্ট তৈরি করবেন",
    thumbnail: "/tutorials/acc.png",
    youtubeId: "KLuTLF3x9sA",
  },
  {
    id: "vendor-management",
    title: "How to list and manage your hotel as a vendor",
    titleBn: "কীভাবে Tofiza-তে ভেন্ডর হয়ে হোটেল পরিচালনা করবেন",
    thumbnail: "/tutorials/vendor.png",
    youtubeId: "KLuTLF3x9sA",
  },
];
