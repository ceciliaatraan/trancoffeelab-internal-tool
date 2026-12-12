"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { and, eq } from "drizzle-orm";
import { db, schema } from "@/db";
import { requireCurrentAdmin } from "@/lib/current-admin";
import { uploadProductImage, deleteProductImage } from "@/lib/supabase";
import { kronorToOre, percentToHundredths } from "@/lib/money-input";
import {
  bundleItemInputSchema,
  bundleItemQuantitySchema,
  productInputSchema,
  variantInputSchema,
} from "@/lib/validation/product";

/**
 * Drizzle wraps the driver's postgres error in a DrizzleQueryError, so the
 * Postgres error code isn't on `err.code` - it's on `err.cause.code`.
 */
function isUniqueViolation(err: unknown): boolean {
  const code = (err as { code?: string } | undefined)?.code;
  const causeCode = (err as { cause?: { code?: string } } | undefined)?.cause?.code;
  return code === "23505" || causeCode === "23505";
}

function friendlyDbError(err: unknown): string {
  if (isUniqueViolation(err)) {
    return "Slug eller SKU används redan av en annan produkt.";
  }
  return "Något gick fel. Försök igen.";
}

function parseProductForm(formData: FormData) {
  return productInputSchema.safeParse({
    slug: formData.get("slug"),
    nameSv: formData.get("nameSv"),
    nameEn: formData.get("nameEn"),
    descriptionSv: formData.get("descriptionSv") || undefined,
    descriptionEn: formData.get("descriptionEn") || undefined,
    sku: formData.get("sku"),
    priceOre: kronorToOre(formData.get("price")?.toString()),
    taxRate: percentToHundredths(formData.get("taxRatePercent")?.toString()),
    weightGrams: formData.get("weightGrams"),
    status: formData.get("status"),
    sortOrder: formData.get("sortOrder") || 0,
    isPreorder: formData.get("isPreorder"),
    expectedShipDate: formData.get("expectedShipDate") || undefined,
  });
}

export async function createProduct(formData: FormData) {
  await requireCurrentAdmin();
  const parsed = parseProductForm(formData);
  if (!parsed.success) {
    redirect(
      `/products/new?error=${encodeURIComponent(parsed.error.issues[0]?.message ?? "Ogiltiga uppgifter")}`,
    );
  }

  let productId: string;
  try {
    const [product] = await db
      .insert(schema.products)
      .values(parsed.data)
      .returning({ id: schema.products.id });
    productId = product.id;
    await db.insert(schema.inventory).values({ productId });
  } catch (err) {
    redirect(`/products/new?error=${encodeURIComponent(friendlyDbError(err))}`);
  }

  revalidatePath("/products");
  redirect(`/products/${productId}`);
}

export async function updateProduct(productId: string, formData: FormData) {
  await requireCurrentAdmin();
  const parsed = parseProductForm(formData);
  if (!parsed.success) {
    redirect(
      `/products/${productId}?error=${encodeURIComponent(parsed.error.issues[0]?.message ?? "Ogiltiga uppgifter")}`,
    );
  }

  try {
    await db
      .update(schema.products)
      .set({ ...parsed.data, updatedAt: new Date() })
      .where(eq(schema.products.id, productId));
  } catch (err) {
    redirect(`/products/${productId}?error=${encodeURIComponent(friendlyDbError(err))}`);
  }

  revalidatePath("/products");
  revalidatePath(`/products/${productId}`);
  redirect(`/products/${productId}?saved=1`);
}

export async function setProductStatus(
  productId: string,
  status: "draft" | "published" | "archived" | "coming_soon" | "pos_only",
) {
  await requireCurrentAdmin();
  await db
    .update(schema.products)
    .set({ status, updatedAt: new Date() })
    .where(eq(schema.products.id, productId));

  revalidatePath("/products");
  revalidatePath(`/products/${productId}`);
}

export async function addProductImage(productId: string, formData: FormData) {
  await requireCurrentAdmin();
  const file = formData.get("image");

  if (!(file instanceof File) || file.size === 0) {
    redirect(`/products/${productId}?error=${encodeURIComponent("Välj en bildfil")}`);
  }

  try {
    const url = await uploadProductImage(productId, file);
    const [product] = await db
      .select({ images: schema.products.images })
      .from(schema.products)
      .where(eq(schema.products.id, productId));

    await db
      .update(schema.products)
      .set({ images: [...(product?.images ?? []), url], updatedAt: new Date() })
      .where(eq(schema.products.id, productId));
  } catch (err) {
    const message = err instanceof Error ? err.message : "Kunde inte ladda upp bild.";
    redirect(`/products/${productId}?error=${encodeURIComponent(message)}`);
  }

  revalidatePath(`/products/${productId}`);
}

export async function removeProductImage(productId: string, url: string) {
  await requireCurrentAdmin();
  const [product] = await db
    .select({ images: schema.products.images })
    .from(schema.products)
    .where(eq(schema.products.id, productId));

  await db
    .update(schema.products)
    .set({
      images: (product?.images ?? []).filter((image) => image !== url),
      updatedAt: new Date(),
    })
    .where(eq(schema.products.id, productId));

  await deleteProductImage(url);
  revalidatePath(`/products/${productId}`);
}

function parseVariantForm(formData: FormData) {
  return variantInputSchema.safeParse({
    nameSv: formData.get("nameSv"),
    nameEn: formData.get("nameEn"),
    sku: formData.get("sku"),
    priceOre: kronorToOre(formData.get("price")?.toString()),
    weightGrams: formData.get("weightGrams"),
    sortOrder: formData.get("sortOrder") || 0,
  });
}

export async function addVariant(productId: string, formData: FormData) {
  await requireCurrentAdmin();
  const parsed = parseVariantForm(formData);
  if (!parsed.success) {
    redirect(
      `/products/${productId}?error=${encodeURIComponent(parsed.error.issues[0]?.message ?? "Ogiltiga uppgifter")}`,
    );
  }

  try {
    const [variant] = await db
      .insert(schema.productVariants)
      .values({ ...parsed.data, productId })
      .returning({ id: schema.productVariants.id });
    await db.insert(schema.inventory).values({ productId, variantId: variant.id });
  } catch (err) {
    redirect(`/products/${productId}?error=${encodeURIComponent(friendlyDbError(err))}`);
  }

  revalidatePath(`/products/${productId}`);
}

export async function updateVariant(
  productId: string,
  variantId: string,
  formData: FormData,
) {
  await requireCurrentAdmin();
  const parsed = parseVariantForm(formData);
  if (!parsed.success) {
    redirect(
      `/products/${productId}?error=${encodeURIComponent(parsed.error.issues[0]?.message ?? "Ogiltiga uppgifter")}`,
    );
  }

  try {
    await db
      .update(schema.productVariants)
      .set({ ...parsed.data, updatedAt: new Date() })
      .where(eq(schema.productVariants.id, variantId));
  } catch (err) {
    redirect(`/products/${productId}?error=${encodeURIComponent(friendlyDbError(err))}`);
  }

  revalidatePath(`/products/${productId}`);
}

export async function deleteVariant(productId: string, variantId: string) {
  await requireCurrentAdmin();
  await db.delete(schema.productVariants).where(eq(schema.productVariants.id, variantId));
  revalidatePath(`/products/${productId}`);
}

/**
 * Samma uppladdningsfunktion som produktbilder (uploadProductImage tar
 * bara ett id att namnge lagringssökvägen efter - inte kopplad till
 * products-tabellen), men sparas på varianten. Tom bildlista på
 * varianten faller tillbaka på produktens egna bilder, se
 * lib/queries/cart.ts och public-products.ts.
 */
export async function addVariantImage(
  productId: string,
  variantId: string,
  formData: FormData,
) {
  await requireCurrentAdmin();
  const file = formData.get("image");

  if (!(file instanceof File) || file.size === 0) {
    redirect(`/products/${productId}?error=${encodeURIComponent("Välj en bildfil")}`);
  }

  try {
    const url = await uploadProductImage(variantId, file);
    const [variant] = await db
      .select({ images: schema.productVariants.images })
      .from(schema.productVariants)
      .where(eq(schema.productVariants.id, variantId));

    await db
      .update(schema.productVariants)
      .set({ images: [...(variant?.images ?? []), url], updatedAt: new Date() })
      .where(eq(schema.productVariants.id, variantId));
  } catch (err) {
    const message = err instanceof Error ? err.message : "Kunde inte ladda upp bild.";
    redirect(`/products/${productId}?error=${encodeURIComponent(message)}`);
  }

  revalidatePath(`/products/${productId}`);
}

export async function removeVariantImage(productId: string, variantId: string, url: string) {
  await requireCurrentAdmin();
  const [variant] = await db
    .select({ images: schema.productVariants.images })
    .from(schema.productVariants)
    .where(eq(schema.productVariants.id, variantId));

  await db
    .update(schema.productVariants)
    .set({
      images: (variant?.images ?? []).filter((image) => image !== url),
      updatedAt: new Date(),
    })
    .where(eq(schema.productVariants.id, variantId));

  await deleteProductImage(url);
  revalidatePath(`/products/${productId}`);
}

function friendlyBundleDbError(err: unknown): string {
  if (isUniqueViolation(err)) {
    return "Den komponenten är redan kopplad till det här kitet.";
  }
  return "Något gick fel. Försök igen.";
}

/**
 * Select-värdet från "Lägg till komponent"-formuläret kodar både produkt
 * och (om produkten har varianter) vilken variant: "<productId>" eller
 * "<productId>:<variantId>". Se product-bundle_items-kommentaren i
 * db/schema/catalog.ts för varför en specifik variant behövs när
 * komponenten har flera (annars pekar kitet på fel lagerrad).
 */
function parseComponentValue(
  value: FormDataEntryValue | null,
): { componentProductId: string; componentVariantId: string | null } | null {
  if (typeof value !== "string" || value.length === 0) return null;
  const [componentProductId, componentVariantId] = value.split(":");
  if (!componentProductId) return null;
  return { componentProductId, componentVariantId: componentVariantId || null };
}

export async function addBundleItem(productId: string, formData: FormData) {
  await requireCurrentAdmin();
  const component = parseComponentValue(formData.get("component"));
  const parsed = bundleItemInputSchema.safeParse({
    componentProductId: component?.componentProductId,
    componentVariantId: component?.componentVariantId ?? null,
    quantity: formData.get("quantity"),
  });
  if (!parsed.success) {
    redirect(
      `/products/${productId}?error=${encodeURIComponent(parsed.error.issues[0]?.message ?? "Ogiltiga uppgifter")}`,
    );
  }

  if (parsed.data.componentProductId === productId) {
    redirect(
      `/products/${productId}?error=${encodeURIComponent("En produkt kan inte vara sin egen kit-komponent.")}`,
    );
  }

  try {
    await db.insert(schema.productBundleItems).values({
      bundleProductId: productId,
      componentProductId: parsed.data.componentProductId,
      componentVariantId: parsed.data.componentVariantId,
      quantity: parsed.data.quantity,
    });
  } catch (err) {
    redirect(`/products/${productId}?error=${encodeURIComponent(friendlyBundleDbError(err))}`);
  }

  revalidatePath(`/products/${productId}`);
  revalidatePath("/inventory");
}

export async function updateBundleItemQuantity(
  productId: string,
  bundleItemId: string,
  formData: FormData,
) {
  await requireCurrentAdmin();
  const parsed = bundleItemQuantitySchema.safeParse({ quantity: formData.get("quantity") });
  if (!parsed.success) {
    redirect(
      `/products/${productId}?error=${encodeURIComponent(parsed.error.issues[0]?.message ?? "Ogiltigt antal")}`,
    );
  }

  await db
    .update(schema.productBundleItems)
    .set({ quantity: parsed.data.quantity })
    .where(
      and(
        eq(schema.productBundleItems.id, bundleItemId),
        eq(schema.productBundleItems.bundleProductId, productId),
      ),
    );

  revalidatePath(`/products/${productId}`);
  revalidatePath("/inventory");
}

export async function removeBundleItem(productId: string, bundleItemId: string) {
  await requireCurrentAdmin();
  await db
    .delete(schema.productBundleItems)
    .where(
      and(
        eq(schema.productBundleItems.id, bundleItemId),
        eq(schema.productBundleItems.bundleProductId, productId),
      ),
    );

  revalidatePath(`/products/${productId}`);
  revalidatePath("/inventory");
}
