import { MovieImage } from "@/components/MovieImage";

export function PageHeader({
  eyebrow,
  title,
  description,
  image,
}: {
  eyebrow?: string;
  title: string;
  description?: string;
  image?: string;
}) {
  return (
    <div className="relative overflow-hidden pt-6 md:pt-9 pb-5">
      {image && (
        <>
          <MovieImage
            src={image}
            alt=""
            kind="backdrop"
            loading="eager"
            className="absolute inset-0 h-full w-full object-cover opacity-30 scale-105"
          />
          <div
            className="absolute inset-0"
            style={{
              background:
                "linear-gradient(180deg, rgba(6,6,8,0.55) 0%, rgba(6,6,8,0.85) 60%, var(--bg-page) 100%)",
            }}
          />
        </>
      )}
      <div className="relative z-10 max-w-[1600px] mx-auto px-4 md:px-10 animate-fade-in">
        {eyebrow && (
          <div className="mb-3 block">
            <div className="inline-flex items-center gap-2 rounded-full glass-pill px-3 py-1">
              <span
                className="h-1.5 w-1.5 rounded-full"
                style={{ backgroundColor: "var(--accent)" }}
              />
              <p className="ame-kicker">{eyebrow}</p>
            </div>
          </div>
        )}
        <h1 className="block w-full text-left text-3xl sm:text-4xl md:text-5xl font-bold tracking-tight ame-display text-white">
          {title}
        </h1>
        {description && (
          <p className="mt-2.5 text-sm sm:text-base text-white/60 max-w-2xl leading-relaxed">
            {description}
          </p>
        )}
      </div>
    </div>
  );
}
