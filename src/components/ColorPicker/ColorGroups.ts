import { ColorGroup } from './types';

const colorGroups: ColorGroup[] = [
  // Primary Colors
  {
    base: { name: 'red', hex: '#FF0000', label: 'Red' },
    shades: [
      { name: 'darkred', hex: '#8B0000', label: 'Dark Red' },
      { name: 'firebrick', hex: '#B22222', label: 'Fire Brick' },
      { name: 'crimson', hex: '#DC143C', label: 'Crimson' },
      { name: 'indianred', hex: '#CD5C5C', label: 'Indian Red' },
      { name: 'red', hex: '#FF0000', label: 'Red' },
      { name: 'darksalmon', hex: '#E9967A', label: 'Dark Salmon' },
      { name: 'lightcoral', hex: '#F08080', label: 'Light Coral' },
      { name: 'salmon', hex: '#FA8072', label: 'Salmon' },
      { name: 'lightsalmon', hex: '#FFA07A', label: 'Light Salmon' },
    ],
  },
  {
    base: { name: 'blue', hex: '#0000FF', label: 'Blue' },
    shades: [
      { name: 'navy', hex: '#000080', label: 'Navy' },
      { name: 'darkblue', hex: '#00008B', label: 'Dark Blue' },
      { name: 'mediumblue', hex: '#0000CD', label: 'Medium Blue' },
      { name: 'blue', hex: '#0000FF', label: 'Blue' },
      { name: 'royalblue', hex: '#4169E1', label: 'Royal Blue' },
      { name: 'steelblue', hex: '#4682B4', label: 'Steel Blue' },
      { name: 'dodgerblue', hex: '#1E90FF', label: 'Dodger Blue' },
      { name: 'deepskyblue', hex: '#00BFFF', label: 'Deep Sky Blue' },
      { name: 'lightskyblue', hex: '#87CEEB', label: 'Light Sky Blue' },
      { name: 'lightblue', hex: '#ADD8E6', label: 'Light Blue' },
    ],
  },
  {
    base: { name: 'green', hex: '#008000', label: 'Green' },
    shades: [
      { name: 'darkgreen', hex: '#006400', label: 'Dark Green' },
      { name: 'green', hex: '#008000', label: 'Green' },
      { name: 'forestgreen', hex: '#228B22', label: 'Forest Green' },
      { name: 'seagreen', hex: '#2E8B57', label: 'Sea Green' },
      { name: 'mediumseagreen', hex: '#3CB371', label: 'Medium Sea Green' },
      { name: 'limegreen', hex: '#32CD32', label: 'Lime Green' },
      { name: 'springgreen', hex: '#00FF7F', label: 'Spring Green' },
      { name: 'lightgreen', hex: '#90EE90', label: 'Light Green' },
      { name: 'palegreen', hex: '#98FB98', label: 'Pale Green' },
    ],
  },
  // Secondary Colors
  {
    base: { name: 'purple', hex: '#800080', label: 'Purple' },
    shades: [
      { name: 'indigo', hex: '#4B0082', label: 'Indigo' },
      { name: 'darkmagenta', hex: '#8B008B', label: 'Dark Magenta' },
      { name: 'purple', hex: '#800080', label: 'Purple' },
      { name: 'darkorchid', hex: '#9932CC', label: 'Dark Orchid' },
      { name: 'mediumpurple', hex: '#9370DB', label: 'Medium Purple' },
      { name: 'mediumorchid', hex: '#BA55D3', label: 'Medium Orchid' },
      { name: 'orchid', hex: '#DA70D6', label: 'Orchid' },
      { name: 'violet', hex: '#EE82EE', label: 'Violet' },
      { name: 'plum', hex: '#DDA0DD', label: 'Plum' },
      { name: 'lavender', hex: '#E6E6FA', label: 'Lavender' },
    ],
  },
  {
    base: { name: 'orange', hex: '#FFA500', label: 'Orange' },
    shades: [
      { name: 'orangered', hex: '#FF4500', label: 'Orange Red' },
      { name: 'tomato', hex: '#FF6347', label: 'Tomato' },
      { name: 'coral', hex: '#FF7F50', label: 'Coral' },
      { name: 'darkorange', hex: '#FF8C00', label: 'Dark Orange' },
      { name: 'orange', hex: '#FFA500', label: 'Orange' },
      { name: 'gold', hex: '#FFD700', label: 'Gold' },
      { name: 'peachpuff', hex: '#FFDAB9', label: 'Peach Puff' },
      { name: 'navajowhite', hex: '#FFDEAD', label: 'Navajo White' },
      { name: 'moccasin', hex: '#FFE4B5', label: 'Moccasin' },
    ],
  },
  {
    base: { name: 'yellow', hex: '#FFFF00', label: 'Yellow' },
    shades: [
      { name: 'darkkhaki', hex: '#BDB76B', label: 'Dark Khaki' },
      { name: 'khaki', hex: '#F0E68C', label: 'Khaki' },
      { name: 'palegoldenrod', hex: '#EEE8AA', label: 'Pale Goldenrod' },
      { name: 'yellow', hex: '#FFFF00', label: 'Yellow' },
      {
        name: 'lightgoldenrodyellow',
        hex: '#FAFAD2',
        label: 'Light Goldenrod Yellow',
      },
      { name: 'lemonchiffon', hex: '#FFFACD', label: 'Lemon Chiffon' },
      { name: 'lightyellow', hex: '#FFFFE0', label: 'Light Yellow' },
      { name: 'papayawhip', hex: '#FFEFD5', label: 'Papaya Whip' },
    ],
  },
  // Neutral Colors
  {
    base: { name: 'gray', hex: '#808080', label: 'Gray' },
    shades: [
      { name: 'black', hex: '#000000', label: 'Black' },
      { name: 'darkslategray', hex: '#2F4F4F', label: 'Dark Slate Gray' },
      { name: 'dimgray', hex: '#696969', label: 'Dim Gray' },
      { name: 'gray', hex: '#808080', label: 'Gray' },
      { name: 'slategray', hex: '#708090', label: 'Slate Gray' },
      { name: 'lightslategray', hex: '#778899', label: 'Light Slate Gray' },
      { name: 'darkgray', hex: '#A9A9A9', label: 'Dark Gray' },
      { name: 'silver', hex: '#C0C0C0', label: 'Silver' },
      { name: 'lightgray', hex: '#D3D3D3', label: 'Light Gray' },
      { name: 'gainsboro', hex: '#DCDCDC', label: 'Gainsboro' },
      { name: 'whitesmoke', hex: '#F5F5F5', label: 'White Smoke' },
      { name: 'white', hex: '#FFFFFF', label: 'White' },
    ],
  },
  {
    base: { name: 'brown', hex: '#A52A2A', label: 'Brown' },
    shades: [
      { name: 'maroon', hex: '#800000', label: 'Maroon' },
      { name: 'saddlebrown', hex: '#8B4513', label: 'Saddle Brown' },
      { name: 'brown', hex: '#A52A2A', label: 'Brown' },
      { name: 'sienna', hex: '#A0522D', label: 'Sienna' },
      { name: 'chocolate', hex: '#D2691E', label: 'Chocolate' },
      { name: 'peru', hex: '#CD853F', label: 'Peru' },
      { name: 'rosybrown', hex: '#BC8F8F', label: 'Rosy Brown' },
      { name: 'sandybrown', hex: '#F4A460', label: 'Sandy Brown' },
      { name: 'burlywood', hex: '#DEB887', label: 'Burly Wood' },
      { name: 'tan', hex: '#D2B48C', label: 'Tan' },
    ],
  },
  {
    base: { name: 'teal', hex: '#008080', label: 'Teal' },
    shades: [
      { name: 'darkcyan', hex: '#008B8B', label: 'Dark Cyan' },
      { name: 'teal', hex: '#008080', label: 'Teal' },
      { name: 'lightseagreen', hex: '#20B2AA', label: 'Light Sea Green' },
      { name: 'cadetblue', hex: '#5F9EA0', label: 'Cadet Blue' },
      { name: 'darkturquoise', hex: '#00CED1', label: 'Dark Turquoise' },
      { name: 'mediumturquoise', hex: '#48D1CC', label: 'Medium Turquoise' },
      { name: 'turquoise', hex: '#40E0D0', label: 'Turquoise' },
      { name: 'aquamarine', hex: '#7FFFD4', label: 'Aquamarine' },
      { name: 'paleturquoise', hex: '#AFEEEE', label: 'Pale Turquoise' },
    ],
  },
];

export default colorGroups;
