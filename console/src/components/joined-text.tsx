import { joinedPieces } from '../lib/joinedPieces';

// A line of text whose words joined by hyphens stay whole (joinedPieces.ts): the page breaks the line around them.
export function JoinedText({ text }: { text: string }) {
  return (
    <>
      {joinedPieces(text).map((piece, index) =>
        index % 2 === 1 ? (
          <span key={index} className="keep-together">
            {piece}
          </span>
        ) : (
          piece
        ),
      )}
    </>
  );
}
